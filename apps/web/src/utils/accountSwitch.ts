/**
 * Jawne przełączenie konta z panelu organizatora (`?switch=1`).
 *
 * Link „Zaloguj jako pielgrzym" prowadzi do `/logowanie`, ale żywa sesja
 * pielgrzyma odbijałaby bramka gościa (albo strażnik konta demo wracałby do
 * panelu) - link zapętlałby się między aplikacjami zamiast pokazać formularz.
 * Dlatego start aplikacji najpierw czyści sesję pielgrzyma (patrz `appData`),
 * zanim cokolwiek ją odczyta. Zwykłe wylogowanie zostaje per-aplikacja (A-05).
 */

export const ACCOUNT_SWITCH_PARAM = 'switch'

const queryStringOf = (part: string): string => {
  const question = part.indexOf('?')
  return question === -1 ? '' : part.slice(question + 1)
}

const hasSwitchParam = (query: string): boolean =>
  query
    .split('&')
    .some((pair) => pair === ACCOUNT_SWITCH_PARAM || pair.startsWith(`${ACCOUNT_SWITCH_PARAM}=`))

/**
 * Czy adres niesie jawne żądanie przełączenia konta. Działa dla URL-i
 * z query w ścieżce (history mode) i w hashu (hash-router w Cordovie).
 * `href` wstrzyknięty dla testów; domyślnie bieżący adres.
 */
export const wantsAccountSwitch = (href?: string): boolean => {
  const raw =
    href ??
    (typeof window === 'undefined' || typeof window.location === 'undefined' ? '' : window.location.href)
  if (!raw) return false
  const hashIndex = raw.indexOf('#')
  const pathPart = hashIndex === -1 ? raw : raw.slice(0, hashIndex)
  const hashPart = hashIndex === -1 ? '' : raw.slice(hashIndex + 1)
  return hasSwitchParam(queryStringOf(pathPart)) || hasSwitchParam(queryStringOf(hashPart))
}
