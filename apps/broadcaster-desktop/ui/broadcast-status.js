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
