import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildPublicAppUrl, isDeviceReachableHttpUrl, resolveRedistributableUrl } from '../publicLinks'

type MutableWindow = Window & { cordova?: unknown }

afterEach(() => {
  delete (window as MutableWindow).cordova
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('isDeviceReachableHttpUrl', () => {
  it('odrzuca adresy lokalne WebView', () => {
    expect(isDeviceReachableHttpUrl('http://localhost/documents/a.pdf')).toBe(false)
    expect(isDeviceReachableHttpUrl('http://127.0.0.1:8090/api/files/a.pdf')).toBe(false)
    expect(isDeviceReachableHttpUrl('nie-url')).toBe(false)
  })

  it('przyjmuje publiczny HTTPS i emulatorowy host', () => {
    expect(isDeviceReachableHttpUrl('https://example.org/documents/a.pdf')).toBe(true)
    expect(isDeviceReachableHttpUrl('http://10.0.2.2:8080/api/files/a.pdf')).toBe(true)
  })
})

describe('buildPublicAppUrl', () => {
  it('buduje link z VITE_PUBLIC_APP_URL, bez localhost', () => {
    expect(buildPublicAppUrl('/spiewnik/piesn', 'https://example.org')).toBe(
      'https://example.org/spiewnik/piesn',
    )
  })

  it('w Cordowie bez publicznego originu zwraca pusty link', () => {
    ;(window as MutableWindow).cordova = {}
    expect(buildPublicAppUrl('/modlitwy/x', '')).toBe('')
  })
})

describe('resolveRedistributableUrl', () => {
  it('lokalny plik pakietu zamienia na publiczny origin', () => {
    expect(resolveRedistributableUrl('/documents/NASZA_SLUZBA_12_2025.pdf', 'https://example.org', '')).toBe(
      'https://example.org/documents/NASZA_SLUZBA_12_2025.pdf',
    )
  })

  it('publiczny PDF z API zostawia bez zmian', () => {
    const url = 'https://api.example.org/api/files/d1/a.pdf'
    expect(resolveRedistributableUrl(url, 'https://example.org', '')).toBe(url)
  })

  it('lokalne API przepisuje na publiczny origin', () => {
    expect(
      resolveRedistributableUrl('http://localhost:8090/api/files/d1/a.pdf', 'https://example.org', ''),
    ).toBe('https://example.org/api/files/d1/a.pdf')
  })

  it('bez publicznego originu nie tworzy adresu localhost', () => {
    expect(resolveRedistributableUrl('/documents/a.pdf', '', 'http://10.0.2.2:8080')).toBe('')
    expect(resolveRedistributableUrl('/api/files/a.pdf', '', 'http://localhost:8090')).toBe('')
    expect(resolveRedistributableUrl('http://localhost/a.pdf', '', '')).toBe('')
  })

  it('ścieżkę /api/ może oprzeć na VITE_PB_URL (emulator)', () => {
    expect(resolveRedistributableUrl('/api/files/d1/a.pdf', '', 'http://10.0.2.2:8080')).toBe(
      'http://10.0.2.2:8080/api/files/d1/a.pdf',
    )
  })

  it('przepisuje loopbackowy VITE_PB_URL na origin strony z sieci lokalnej', () => {
    vi.stubEnv('VITE_PB_URL', 'http://localhost:8080')
    vi.stubGlobal('location', { origin: 'http://192.168.1.50:8080' })
    expect(resolveRedistributableUrl('/api/files/d1/a.pdf', '')).toBe(
      'http://192.168.1.50:8080/api/files/d1/a.pdf',
    )
  })
})
