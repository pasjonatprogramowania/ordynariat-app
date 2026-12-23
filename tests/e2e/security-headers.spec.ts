import { expect, test } from '@playwright/test'

/**
 * R-06: regresja nagłówków bezpieczeństwa i braku naruszeń CSP.
 * Wymaga uruchomionego stacku: E2E_BASE_URL=https://<domena> npx playwright test.
 */
const BASE = process.env.E2E_BASE_URL || ''

export const EXPECTED_HEADERS = {
  'strict-transport-security': /max-age=(\d+).*includeSubDomains/i,
  'x-frame-options': /^DENY$/i,
  'x-content-type-options': /^nosniff$/i,
  'referrer-policy': /^strict-origin-when-cross-origin$/i,
  'permissions-policy': /geolocation=\(self\)/i,
}

const headersOf = async (path: string) => {
  const response = await fetch(`${BASE}${path}`, { redirect: 'manual' })
  return { status: response.status, headers: response.headers }
}

test.describe('nagłówki bezpieczeństwa (R-06)', () => {
  test.skip(!BASE, 'ustaw E2E_BASE_URL, aby uruchomić testy nagłówków')

  for (const path of ['/', '/logowanie', '/admin/', '/api/health']) {
    test(`komplet nagłówków na ${path}`, async () => {
      const { headers } = await headersOf(path)
      for (const [name, pattern] of Object.entries(EXPECTED_HEADERS)) {
        expect(headers.get(name), name).not.toBeNull()
        expect(headers.get(name) ?? '').toMatch(pattern)
      }
    })
  }

  test('CSP: script-src bez unsafe-inline, unsafe-eval i WebAssembly (ADR-0125)', async () => {
    const { headers } = await headersOf('/')
    const csp = headers.get('content-security-policy') ?? ''
    const scriptSrc = csp.split(';').find((part) => part.trim().startsWith('script-src')) ?? ''
    expect(scriptSrc).not.toContain('unsafe-inline')
    expect(csp).not.toMatch(/unsafe-eval/i)
    expect(csp).toMatch(/worker-src 'self'(;|$)/)
    expect(headers.get('permissions-policy')).toContain('microphone=()')
  })

  test('CSP: kafelki mapy dozwolone, inne originy nie', async () => {
    const { headers } = await headersOf('/')
    const csp = headers.get('content-security-policy') ?? ''
    expect(csp).toContain('https://*.tile.openstreetmap.org')
    expect(csp).not.toContain('https://example.com')
  })

  test('panel /_/ zwraca 404', async () => {
    const { status } = await headersOf('/_/')
    expect(status).toBe(404)
  })
})

test.describe('brak naruszeń CSP w aplikacji', () => {
  test.skip(!BASE, 'ustaw E2E_BASE_URL, aby uruchomić testy naruszeń CSP')

  for (const path of ['/', '/logowanie', '/plan', '/spiewnik', '/mapa', '/admin/uczestnicy']) {
    test(`zero naruszeń CSP na ${path}`, async ({ page }) => {
      const violations: string[] = []
      page.on('console', (message) => {
        if (message.text().includes('Content Security Policy')) violations.push(message.text())
      })
      await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' })
      expect(violations).toEqual([])
    })
  }
})
