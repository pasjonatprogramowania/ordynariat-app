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

/** Nazwa urządzenia bez numeru, który Windows dopisuje po zmianie gniazda USB („2- ”). */
function nameWithoutPortNumber(name) {
  return name.replace(/^([^(]*\(|(?!.*\())\d+- /, '$1')
}

/**
 * Urządzenie i źródło dźwięku, które okno pokazuje dla tych ustawień (ta sama reguła co
 * `pick_input_device` w Rust): zapisane urządzenie, jeśli jest na liście (albo lista jest
 * pusta), także pod nazwą z innym numerem gniazda; bez zapisanego domyślne wejście systemu.
 * `reason` mówi, co wybór znaczy dla startu:
 * - `saved`: start użyje `deviceId`,
 * - `renamed`: to samo urządzenie w innym gnieździe; start użyje `deviceId`,
 * - `system-default`: nic nie wybrano; start weźmie domyślne wejście systemu,
 * - `saved-missing`: zapisane urządzenie zniknęło; start odmówi, dopóki nie wybierzesz innego,
 * - `ambiguous`: pasuje kilka urządzeń; start odmówi, dopóki nie wybierzesz jednego,
 * - `file`: dźwięk daje odtwarzacz w oknie, urządzenie jest niepotrzebne.
 */
export function audioChoice(settings, devices = []) {
  if (text(settings?.audio_source) === 'file') {
    return { deviceId: null, audioSource: 'file', reason: 'file' }
  }
  const audioSource = 'microphone'
  // Rust porównuje zapisane id po obcięciu spacji (`str::trim`).
  const saved = text(settings?.selected_device_id).trim()
  if (!saved) {
    const deviceId = devices.find((device) => device.is_default)?.id ?? null
    return { deviceId, audioSource, reason: 'system-default' }
  }
  if (devices.length === 0 || devices.some((device) => device.id === saved)) {
    return { deviceId: saved, audioSource, reason: 'saved' }
  }
  const name = nameWithoutPortNumber(saved)
  const same = devices.filter((device) => nameWithoutPortNumber(device.id) === name)
  if (same.length === 1) return { deviceId: same[0].id, audioSource, reason: 'renamed' }
  return { deviceId: null, audioSource, reason: same.length > 1 ? 'ambiguous' : 'saved-missing' }
}

/** Odmowa startu dla tych ustawień (ta sama treść co `pick_input_device` w Rust) albo `null`. */
export function audioStartRefusal(settings, devices = []) {
  const { reason } = audioChoice(settings, devices)
  const saved = text(settings?.selected_device_id).trim()
  if (reason === 'saved-missing') {
    return `Nie znaleziono urządzenia wejściowego: ${saved}. Wybierz inne wejście audio.`
  }
  if (reason === 'ambiguous') {
    return `Jest kilka urządzeń o nazwie ${nameWithoutPortNumber(saved)}. Wybierz jedno z listy urządzeń.`
  }
  return null
}

/**
 * Kanały do wyboru dla tych ustawień: liczba kanałów urządzenia i wybrany kanał (od 1).
 * `selected` = `null` znaczy najgłośniejszy kanał, także gdy urządzenie nie ma zapisanego.
 */
export function channelChoice(settings, devices = []) {
  const { deviceId } = audioChoice(settings, devices)
  const count = devices.find((device) => device.id === deviceId)?.channels ?? 0
  const saved = settings?.input_channel ?? null
  return { count, selected: saved !== null && saved <= count ? saved : null }
}

/** Zdanie nad przyciskiem startu: skąd pójdzie dźwięk albo dlaczego start odmówi. */
export function describeAudioSource(settings, devices = []) {
  const { deviceId, reason } = audioChoice(settings, devices)
  if (reason === 'file') return 'Dźwięk z: plik lub link'
  const refusal = audioStartRefusal(settings, devices)
  if (refusal) return refusal
  if (deviceId === null) return 'Dźwięk z: domyślne wejście systemu'
  const name = devices.find((device) => device.id === deviceId)?.name ?? deviceId
  const { count, selected } = channelChoice(settings, devices)
  const channel = count > 1 && selected !== null ? `, kanał ${selected}` : ''
  const note = {
    'system-default': ' (domyślne wejście systemu)',
    renamed: ' (zapisane urządzenie w innym gnieździe)',
  }[reason]
  return `Dźwięk z: ${name}${channel}${note ?? ''}`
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
