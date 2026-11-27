/**
 * Publiczne adresy treści i linków do udostępniania.
 *
 * W Cordowie `window.location` to `http://localhost/index.html#/...`, więc
 * ani tego adresu, ani względnych ścieżek `/documents/...` nie wolno wysyłać
 * do systemowej przeglądarki. Publiczny origin pochodzi z `VITE_PUBLIC_APP_URL`.
 */
import { apiBaseForPage } from '@ordynariat/shared'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

/** Adres http(s) osiągalny z systemowej przeglądarki (nie lokalny WebView). */
export const isDeviceReachableHttpUrl = (value: string | null | undefined): boolean => {
  if (!value) return false
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !LOCAL_HOSTS.has(url.hostname)
  } catch {
    return false
  }
}

/** Publiczny origin aplikacji bez końcowego ukośnika; `''`, gdy brak lub błędny. */
export const publicAppBase = (raw = import.meta.env.VITE_PUBLIC_APP_URL): string => {
  if (!raw) return ''
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.toString().replace(/\/$/, '')
  } catch {
    return ''
  }
}

/**
 * Link do bieżącej trasy w publicznej aplikacji. W webie bez konfiguracji
 * zostaje origin strony; w Cordowie bez `VITE_PUBLIC_APP_URL` — `''`.
 */
export const buildPublicAppUrl = (path: string, base = publicAppBase()): string => {
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (base) return `${base}${normalized}`
  if (typeof window !== 'undefined' && !isCordovaApp()) return `${window.location.origin}${normalized}`
  return ''
}

/** Bazowy adres API widziany z urządzenia (kolejność: publiczna aplikacja, potem API). */
const apiBase = (): string => {
  const raw = apiBaseForPage(import.meta.env.VITE_PB_URL ?? '', globalThis.location?.origin ?? '')
  if (!raw) return ''
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString().replace(/\/$/, '') : ''
  } catch {
    return ''
  }
}

/**
 * Adres pliku dokumentu, który można otworzyć poza WebView.
 *
 * - pełny adres publiczny — bez zmian,
 * - pełny adres lokalny (`localhost`) — przepisany na `VITE_PUBLIC_APP_URL`
 *   (publiczny reverse proxy ma te same ścieżki),
 * - ścieżka `/documents/...` albo `/api/files/...` — doklejona do publicznego
 *   originu; `/api/*` może też korzystać z `VITE_PB_URL`,
 * - brak publicznego originu — `''` (wołający pokazuje komunikat).
 */
export const resolveRedistributableUrl = (
  raw: string | null | undefined,
  appBase = publicAppBase(),
  pbUrl = apiBase(),
): string => {
  const value = raw?.trim()
  if (!value) return ''

  const fromBase = (base: string, path: string): string => (base ? `${base}${path}` : '')
  const apiBaseUrl = isDeviceReachableHttpUrl(pbUrl) ? pbUrl : ''

  if (/^https?:\/\//i.test(value)) {
    if (isDeviceReachableHttpUrl(value)) return value
    try {
      const url = new URL(value)
      if (url.pathname.startsWith('/api/')) {
        return fromBase(appBase || apiBaseUrl, url.pathname + url.search)
      }
      return fromBase(appBase, url.pathname + url.search)
    } catch {
      return ''
    }
  }

  if (value.startsWith('/')) {
    if (value.startsWith('/api/')) return fromBase(appBase || apiBaseUrl, value)
    return fromBase(appBase, value)
  }

  return fromBase(appBase, `/${value}`)
}
