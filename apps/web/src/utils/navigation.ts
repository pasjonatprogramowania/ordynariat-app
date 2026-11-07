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
import { Platform } from 'quasar'

/** Minimalny kształt detekcji Quasara potrzebny do wyboru mapy. */
export interface NavigationPlatform {
  android?: boolean
  ios?: boolean
}

export interface NavigationOptions {
  /** Etykieta punktu (np. nazwa atrakcji); kodowana w linku. */
  label?: string
  /** Domyślnie `navigator.userAgent`, gdy dostępny. Wstrzykiwany w testach. */
  userAgent?: string
  /**
   * Wstrzyknięta detekcja platformy (testy). Gdy podana, rozstrzyga sama;
   * w runtime domyślnie `Platform.is` z Quasara (wykrywa też iPadOS
   * z desktopowym UA, czego regex na UA nie potrafi).
   */
  platform?: NavigationPlatform
}

const isValidCoord = (lat: number, lng: number): boolean =>
  Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180

const currentUserAgent = (): string | undefined =>
  typeof navigator === 'undefined' ? undefined : navigator.userAgent

export const buildNavigationUrl = (lat: number, lng: number, opts: NavigationOptions = {}): string => {
  if (!isValidCoord(lat, lng)) throw new Error(`Niepoprawne współrzędne: ${lat}, ${lng}`)
  const ua = opts.userAgent ?? currentUserAgent() ?? ''
  const label = opts.label?.trim()

  // Wstrzyknięta platforma rozstrzyga sama (testy nie zależą od UA).
  if (opts.platform !== undefined) {
    if (opts.platform.android) {
      const query = label ? `${lat},${lng}(${encodeURIComponent(label)})` : `${lat},${lng}`
      return `geo:${lat},${lng}?q=${query}`
    }
    if (opts.platform.ios) {
      const params = new URLSearchParams({ daddr: `${lat},${lng}` })
      if (label) params.set('q', label)
      return `https://maps.apple.com/?${params.toString()}`
    }
    const params = new URLSearchParams({ api: '1', destination: `${lat},${lng}` })
    return `https://www.google.com/maps/dir/?${params.toString()}`
  }

  // Runtime: najpierw Quasar (naprawia iPadOS z desktopowym UA "Macintosh"),
  // potem fallback na regex UA (środowiska bez Quasara / stare testy).
  if (Platform.is?.android === true || /android/i.test(ua)) {
    const query = label ? `${lat},${lng}(${encodeURIComponent(label)})` : `${lat},${lng}`
    return `geo:${lat},${lng}?q=${query}`
  }
  if (Platform.is?.ios === true || /iphone|ipad|ipod/i.test(ua)) {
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
