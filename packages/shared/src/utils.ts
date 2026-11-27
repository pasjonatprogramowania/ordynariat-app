/**
 * Drobne narzędzia wspólne dla obu aplikacji.
 * Bez zależności zewnętrznych i bez Vue.
 */

/**
 * Maskuje adres e-mail w logach: `j***@example.com` (AGENTS.md § 5, R-05).
 * Implementacja żyje w `logging/maskEmail.ts` - jedno źródło prawdy.
 */
export { maskEmail } from './logging/maskEmail.js'

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
const isHttpUrl = (url: URL): boolean => url.protocol === 'http:' || url.protocol === 'https:'

/**
 * Bazowy adres API widziany z bieżącego urządzenia.
 *
 * Build dev wskazuje `localhost`, co na telefonie w sieci lokalnej oznacza sam
 * telefon. Gdy strona działa z innego hosta, API jest pod tym samym originem
 * co strona (Caddy proxuje `/api/*`), więc podmieniamy tylko adres loopback.
 */
export const apiBaseForPage = (configured: string, pageOrigin: string): string => {
  try {
    const api = new URL(configured)
    const page = new URL(pageOrigin)
    return isHttpUrl(api) &&
      isHttpUrl(page) &&
      LOOPBACK_HOSTS.has(api.hostname) &&
      !LOOPBACK_HOSTS.has(page.hostname)
      ? page.origin
      : configured
  } catch {
    return configured
  }
}

/** Normalizuje tekst do wyszukiwania: bez wielkości liter i polskich znaków. */
export const normalizeSearchText = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')

/** Zamienia tekst na bezpieczny slug (adresy, nazwy plików). */
export const slugify = (value: string): string =>
  value
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

/**
 * Formatuje polski numer telefonu do `+48 XXX XXX XXX` (ADR-0044).
 * Akceptuje zapis z prefixem `+48`/`0048`, spacje, myślniki i nawiasy;
 * numer, którego nie da się złożyć z 9 cyfr, zwraca bez zmian.
 */
export const formatPhonePl = (value?: string | null): string => {
  const raw = (value ?? '').trim()
  if (!raw) return ''
  let digits = raw.replace(/\D/g, '')
  if (digits.startsWith('0048')) digits = digits.slice(4)
  else if (digits.startsWith('48') && digits.length > 9) digits = digits.slice(2)
  else if (digits.startsWith('0') && digits.length === 10) digits = digits.slice(1)
  if (digits.length !== 9) return raw
  return `+48 ${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 9)}`
}

const PB_SPACE_DATETIME_RE = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)$/

/**
 * Zamienia separator spacji PocketBase (`YYYY-MM-DD HH:mm:ss...`) na `T`
 * wymagane przez parser `Date` w Safari / iOS WebKit.
 */
export const normalizeTimestamp = (value?: string | null): string => {
  const raw = (value ?? '').trim()
  if (!raw) return ''
  return raw.replace(PB_SPACE_DATETIME_RE, '$1T$2')
}

/**
 * Bezpieczne parsowanie znacznika czasu ISO lub PocketBase — zwraca `null`
 * zamiast `Invalid Date`, bezpieczne w Safari/WebKit.
 */
export const parseTimestamp = (value?: string | null): Date | null => {
  const normalized = normalizeTimestamp(value)
  if (!normalized) return null
  const ms = Date.parse(normalized)
  return Number.isNaN(ms) ? null : new Date(ms)
}
