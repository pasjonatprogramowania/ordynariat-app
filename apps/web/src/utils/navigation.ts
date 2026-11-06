/**
 * Przycisk „Nawiguj" otwiera domyślną aplikację map użytkownika, a nie stronę
 * OpenStreetMap. Podkład mapy nadal stanowią kafelki OSM (ADR-0013) — zmiana
 * dotyczy wyłącznie celu przycisku nawigacji.
 *
 * - iOS (iPhone/iPad/iPod): Apple Maps (`https://maps.apple.com/…` otwiera
 *   natywną aplikację, w przeglądarce działa jako strona),
 * - Android: schemat `geo:` (systemowy wybór aplikacji, np. Mapy Google),
 * - reszta (desktop): Google Maps jako fallback.
 */
export interface NavigationOptions {
  /** Etykieta punktu (np. nazwa atrakcji); kodowana w linku. */
  label?: string
  /** Domyślnie `navigator.userAgent`, gdy dostępny. Wstrzykiwany w testach. */
  userAgent?: string
}

const isValidCoord = (lat: number, lng: number): boolean =>
  Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180

const currentUserAgent = (): string | undefined =>
  typeof navigator === 'undefined' ? undefined : navigator.userAgent

export const buildNavigationUrl = (lat: number, lng: number, opts: NavigationOptions = {}): string => {
  if (!isValidCoord(lat, lng)) throw new Error(`Niepoprawne współrzędne: ${lat}, ${lng}`)
  const ua = opts.userAgent ?? currentUserAgent() ?? ''
  const label = opts.label?.trim()

  if (/android/i.test(ua)) {
    const query = label ? `${lat},${lng}(${encodeURIComponent(label)})` : `${lat},${lng}`
    return `geo:${lat},${lng}?q=${query}`
  }
  if (/iphone|ipad|ipod/i.test(ua)) {
    const params = new URLSearchParams({ daddr: `${lat},${lng}` })
    if (label) params.set('q', label)
    return `https://maps.apple.com/?${params.toString()}`
  }
  const params = new URLSearchParams({ api: '1', destination: `${lat},${lng}` })
  return `https://www.google.com/maps/dir/?${params.toString()}`
}

/** Linki http(s) w nowej karcie; schematy natywne (geo:) bez target. */
export const navigationTarget = (url: string): '_blank' | undefined =>
  url.startsWith('http') ? '_blank' : undefined
