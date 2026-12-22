/**
 * ADR-0117: rozpoznawanie odmowy serwera z powodu wyłączonego czatu.
 *
 * Jeden wspólny tekst dla banera kolejki offline i store'a czatu - dwa różne
 * wyrażenia regularne rozjechałyby się przy pierwszej zmianie komunikatu API.
 */
const PILGRIMAGE_CHAT_OFF = 'Czat jest wyłączony w tej pielgrzymce.'
const GROUP_FEATURE_OFF = 'Ta funkcja jest wyłączona dla Twojej grupy.'

/** Tekst błędu bez zgadywania kształtu: obiekty błędów bywają różnych klas. */
const errorText = (error: unknown): string => {
  if (typeof error !== 'object' || error === null) return ''
  const message = 'message' in error && typeof error.message === 'string' ? error.message : ''
  const serverMessage =
    'serverMessage' in error && typeof error.serverMessage === 'string' ? error.serverMessage : ''
  return `${message} ${serverMessage}`
}

const isForbidden = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'kind' in error && error.kind === 'forbidden'

/** Czy tekst to odmowa z powodu wyłączonego czatu pielgrzymki. */
export const isPilgrimageChatOffText = (text?: string | null): boolean =>
  typeof text === 'string' && text.includes(PILGRIMAGE_CHAT_OFF)

/** Czy tekst to odmowa z powodu wyłączonego czatu (pielgrzymka albo funkcja grupy). */
export const isChatOffText = (text?: string | null): boolean =>
  isPilgrimageChatOffText(text) || (typeof text === 'string' && text.includes(GROUP_FEATURE_OFF))

export const isChatOffError = (error?: unknown): boolean =>
  isForbidden(error) && isChatOffText(errorText(error))

export const isPilgrimageChatOffError = (error?: unknown): boolean =>
  isForbidden(error) && isPilgrimageChatOffText(errorText(error))

/** Tekst odmowy serwera, gdy czat wyłączyła cała pielgrzymka. */
export const pilgrimageChatOffMessage = (): string => PILGRIMAGE_CHAT_OFF

/** ADR-0117: komunikat strażnika tras - wyłączony czat pielgrzymki mówi o pielgrzymce, nie o grupie. */
export const featureDisabledNoticeKey = (tabId: string | null, pilgrimageChatDisabled: boolean): string =>
  tabId === 'chat' && pilgrimageChatDisabled ? 'nav.chatPilgrimageDisabled' : 'nav.featureDisabled'
