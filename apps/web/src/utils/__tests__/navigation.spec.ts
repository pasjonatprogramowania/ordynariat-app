/**
 * Testy nawigacji do natywnych map (zakładka Mapa: atrakcje, popupy, wydarzenia).
 *
 * Podkład mapy to kafelki OSM (ADR-0013), ale przycisk „Nawiguj" ma otwierać
 * domyślną aplikację użytkownika: Apple Maps na iOS, wybór aplikacji
 * (geo:) na Androidzie, Google Maps jako fallback na desktopie.
 */
import { describe, expect, it } from 'vitest'
import { buildNavigationUrl, navigationTarget } from '../navigation'

const LAT = 50.812
const LNG = 19.12

describe('buildNavigationUrl', () => {
  it('desktop (brak UA) zwraca fallback Google Maps', () => {
    const url = new URL(buildNavigationUrl(LAT, LNG))
    expect(url.origin + url.pathname).toBe('https://www.google.com/maps/dir/')
    expect(url.searchParams.get('api')).toBe('1')
    expect(url.searchParams.get('destination')).toBe(`${LAT},${LNG}`)
  })

  it('Android zwraca geo: (systemowy wybór aplikacji)', () => {
    const url = buildNavigationUrl(LAT, LNG, {
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
    })
    expect(url).toBe(`geo:${LAT},${LNG}?q=${LAT},${LNG}`)
  })

  it('Android z etykietą koduje nazwę punktu', () => {
    const url = buildNavigationUrl(LAT, LNG, {
      label: 'Jasna Góra',
      userAgent: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/119 Mobile Safari/537.36',
    })
    expect(url).toBe(`geo:${LAT},${LNG}?q=${LAT},${LNG}(Jasna%20G%C3%B3ra)`)
  })

  it('iPhone zwraca Apple Maps', () => {
    const url = new URL(
      buildNavigationUrl(LAT, LNG, {
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
      }),
    )
    expect(url.origin + url.pathname).toBe('https://maps.apple.com/')
    expect(url.searchParams.get('daddr')).toBe(`${LAT},${LNG}`)
  })

  it('iPad zwraca Apple Maps', () => {
    const url = buildNavigationUrl(LAT, LNG, {
      userAgent:
        'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
    })
    expect(url.startsWith('https://maps.apple.com/')).toBe(true)
  })

  it('wstrzyknięta platforma android rozstrzyga bez UA', () => {
    expect(buildNavigationUrl(LAT, LNG, { platform: { android: true } })).toBe(
      `geo:${LAT},${LNG}?q=${LAT},${LNG}`,
    )
  })

  it('wstrzyknięta platforma ios rozstrzyga bez UA', () => {
    const url = buildNavigationUrl(LAT, LNG, { platform: { ios: true } })
    expect(url.startsWith('https://maps.apple.com/')).toBe(true)
  })

  it('iPadOS z desktopowym UA (Macintosh) + platforma ios zwraca Apple Maps', () => {
    const url = buildNavigationUrl(LAT, LNG, {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15',
      platform: { ios: true },
    })
    expect(url.startsWith('https://maps.apple.com/')).toBe(true)
  })

  it('wstrzyknięta pusta platforma zwraca fallback Google Maps', () => {
    const url = new URL(buildNavigationUrl(LAT, LNG, { platform: {} }))
    expect(url.origin + url.pathname).toBe('https://www.google.com/maps/dir/')
  })

  it('niepoprawne współrzędne rzucają błąd', () => {
    expect(() => buildNavigationUrl(Number.NaN, LNG)).toThrow()
    expect(() => buildNavigationUrl(91, LNG)).toThrow()
    expect(() => buildNavigationUrl(LAT, 181)).toThrow()
  })
})

describe('navigationTarget', () => {
  it('linki http(s) otwierają się w nowej karcie', () => {
    expect(navigationTarget('https://www.google.com/maps/dir/?api=1&destination=1,2')).toBe('_blank')
  })

  it('schematy natywne (geo:) bez target', () => {
    expect(navigationTarget(`geo:${LAT},${LNG}?q=${LAT},${LNG}`)).toBeUndefined()
  })
})
