// Czysta logika stanu transmisji w oknie nadawcy (#661): bez DOM, testowana w node:test.
// Kształt statusu musi zgadzać się z `BroadcastStatus` w Rust (serde snake_case):
// { state: "stopped"|"connecting"|"live"|"error", mode, tunnel_url, listeners, error, warning }.

/** Normalny interwał odpytywania stanu (ms). */
export const BROADCAST_POLL_MS = 2000

/** Krótki interwał w trakcie łączenia: stan zmienia się dopiero po wolnym starcie (ms). */
export const BROADCAST_BUSY_POLL_MS = 500

/** Tekst pola albo pusty łańcuch (null, brak pola, same spacje). */
function text(value) {
  return typeof value === 'string' && value.trim() ? value : ''
}

/** Wspólny kształt tego, co okno pokazuje dla stanu. */
function view({ label, tone, message = '', buttonLabel, buttonAction, isBusy = false }) {
  return {
    label,
    tone,
    message,
    buttonLabel,
    buttonAction,
    isBusy,
    nextPollMs: isBusy ? BROADCAST_BUSY_POLL_MS : BROADCAST_POLL_MS,
  }
}

/**
 * Zamienia status transmisji na to, co pokazuje okno.
 *
 * Nieznany stan jest błędem (nigdy „na żywo”): okno nie wie, czy transmisja trwa,
 * więc przycisk bezpiecznie zatrzymuje zamiast uruchamiać drugą.
 */
export function describeBroadcastState(status) {
  const state = text(status?.state)
  const error = text(status?.error)
  const warning = text(status?.warning)

  switch (state) {
    case 'stopped':
      return view({
        label: 'Zatrzymane',
        tone: 'neutral',
        buttonLabel: 'Rozpocznij transmisję',
        buttonAction: 'start',
      })
    case 'connecting':
      // Start trwa w tle; ten sam przycisk anuluje go przez stop_broadcast.
      return view({
        label: 'Łączenie…',
        tone: 'busy',
        buttonLabel: 'Anuluj',
        buttonAction: 'stop',
        isBusy: true,
      })
    case 'live':
      return view({
        label: warning ? 'Na żywo – uwaga' : 'Na żywo',
        tone: warning ? 'warning' : 'live',
        message: warning,
        buttonLabel: 'Zatrzymaj transmisję',
        buttonAction: 'stop',
      })
    case 'error':
      return view({
        label: 'Błąd',
        tone: 'error',
        message: error || 'Transmisja nie powiodła się. Spróbuj ponownie.',
        buttonLabel: 'Spróbuj ponownie',
        buttonAction: 'start',
      })
    default:
      return view({
        label: 'Błąd',
        tone: 'error',
        message:
          error ||
          `Nieznany stan transmisji${state ? ` (${state})` : ''}. Zatrzymaj transmisję i spróbuj ponownie.`,
        buttonLabel: 'Zatrzymaj transmisję',
        buttonAction: 'stop',
      })
  }
}

/**
 * Czy transmisja jest aktywna (trwa albo się uruchamia).
 *
 * Brak transmisji to tylko `stopped` i `error` (błąd kończy transmisję); `connecting`
 * już trwa. Nieznany stan liczy się jako aktywny: wtedy bezpieczniej zatrzymać.
 */
export function isBroadcastActive(status) {
  return describeBroadcastState(status).buttonAction === 'stop'
}

/**
 * Urządzenie i źródło dźwięku, które okno pokazuje dla tych ustawień (ta sama reguła co
 * `pick_input_device` w Rust): zapisane urządzenie, jeśli jest na liście (albo lista jest
 * pusta); inaczej domyślne urządzenie rodzaju źródła, a bez niego pierwsze tego rodzaju.
 * `reason` mówi, co wybór znaczy dla startu:
 * - `saved` / `program`: start użyje `deviceId`,
 * - `system-default`: mikrofon bez swojego urządzenia; start weźmie domyślne wejście systemu,
 * - `saved-missing`: zapisane urządzenie zniknęło; start odmówi, dopóki nie wybierzesz innego,
 * - `file`: dźwięk daje odtwarzacz w oknie, urządzenie jest niepotrzebne,
 * - `no-device`: brak urządzenia rodzaju USB/jack; start odmówi.
 */
export function audioChoice(settings, devices = []) {
  const audioSource = text(settings?.audio_source) || 'microphone'
  if (audioSource === 'file') return { deviceId: null, audioSource, reason: 'file' }
  // Rust porównuje zapisane id po obcięciu spacji (`str::trim`).
  const saved = text(settings?.selected_device_id).trim()
  if (saved && (devices.length === 0 || devices.some((device) => device.id === saved))) {
    return { deviceId: saved, audioSource, reason: 'saved' }
  }
  if (saved) return { deviceId: null, audioSource, reason: 'saved-missing' }
  const ofKind = devices.filter((device) => device.kind === audioSource)
  const programPick = ofKind.find((device) => device.is_default) ?? ofKind[0]
  if (programPick) return { deviceId: programPick.id, audioSource, reason: 'program' }
  if (audioSource === 'microphone') {
    // Rust bierze domyślne wejście systemu: lista pokazuje urządzenie oznaczone jako domyślne.
    return {
      deviceId: devices.find((device) => device.is_default)?.id ?? null,
      audioSource,
      reason: 'system-default',
    }
  }
  return { deviceId: null, audioSource, reason: 'no-device' }
}

/**
 * Zapisane urządzenie do zachowania po zmianie rodzaju źródła dźwięku (`audio_source`).
 * Zostawia wybór tylko wtedy, gdy urządzenie jest na liście i ma wybrany rodzaj;
 * inny rodzaj albo urządzenie spoza listy (odłączone) daje `null`, żeby program
 * wybrał urządzenie nowego rodzaju.
 */
export function deviceForAudioSource(selectedDeviceId, audioSource, devices = []) {
  const saved = text(selectedDeviceId).trim()
  const source = text(audioSource).trim()
  if (!saved || !source) return null
  const device = (devices ?? []).find((item) => item?.id === saved)
  return device?.kind === source ? saved : null
}

/**
 * Stan przycisku instalacji aktualizacji: każda aktywna transmisja (także zmiana trybu,
 * która ją na chwilę zatrzymuje) blokuje instalację, bo aktualizacja restartuje aplikację
 * i przerwałaby transmisję.
 */
export function installUpdateState(status, { switching = false } = {}) {
  const blocked = switching || isBroadcastActive(status)
  return {
    blocked,
    title: blocked ? 'Nie można instalować podczas transmisji.' : '',
  }
}
