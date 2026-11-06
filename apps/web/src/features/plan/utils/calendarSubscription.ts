/**
 * Adresy subskrypcji planu pielgrzymki w kalendarzu.
 *
 * `webcal://` otwiera domyślny kalendarz systemowy (iOS, macOS, Outlook)
 * i dodaje feed jako subskrypcję — kalendarz odświeża go sam, więc zmiany
 * planu w aplikacji trafiają do kalendarza bez ponownego importu.
 * Google Calendar nie obsługuje `webcal://` w adresie strony, dlatego
 * dostaje ten sam feed przez parametr `cid` formularza „Dodaj przez URL”.
 */

import { isDeviceReachableHttpUrl } from '@/utils/publicLinks'

const GOOGLE_SUBSCRIBE_BASE = 'https://calendar.google.com/calendar/render'

/** Feed osiągalny przez systemową przeglądarkę i kalendarz (nie `localhost`). */
export const isPublicFeedUrl = (feedUrl: string | null | undefined): boolean =>
  isDeviceReachableHttpUrl(feedUrl)

/** Zamienia adres http(s) feedu na `webcal://`; `null` dla innego schematu. */
export const webcalUrl = (feedUrl: string | null | undefined): string | null => {
  if (!feedUrl) return null
  try {
    const url = new URL(feedUrl)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    // `URL.protocol` nie pozwala przejść na schemat niespecjalny (webcal),
    // więc podmieniamy prefiks na gotowym, zwalidowanym adresie.
    return feedUrl.replace(/^https?:\/\//i, 'webcal://')
  } catch {
    return null
  }
}

/** Adres „Dodaj przez URL” w Google Calendar; `null`, gdy feed jest niepoprawny. */
export const googleSubscribeUrl = (feedUrl: string | null | undefined): string | null => {
  const webcal = webcalUrl(feedUrl)
  if (!webcal) return null
  return `${GOOGLE_SUBSCRIBE_BASE}?cid=${encodeURIComponent(webcal)}`
}

/**
 * Adres feedu pod domeną strony. Serwer za reverse proxy widzi adres
 * wewnętrzny (np. `http://localhost:8090`), dlatego gdy publiczne API jest
 * tym samym originem co strona, podmieniamy origin na adres z paska przeglądarki.
 * Gdy API stoi pod innym originem (dev, osobna domena), zostawiamy adres serwera.
 */
export const resolveFeedOrigin = (feedUrl: string, pageOrigin: string, apiOrigin: string): string => {
  if (!pageOrigin || !apiOrigin || pageOrigin !== apiOrigin) return feedUrl
  try {
    const url = new URL(feedUrl)
    return new URL(url.pathname + url.search, pageOrigin).toString()
  } catch {
    return feedUrl
  }
}

/** Nazwa pliku pobieranego planu — bez danych osobowych i bez tokenu. */
export const PLAN_ICS_FILENAME = 'plan-pielgrzymki.ics'
