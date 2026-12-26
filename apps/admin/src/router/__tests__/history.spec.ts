/**
 * Hash router w APK: baza musi wskazywać plik `index.html`, bo Cordova
 * nie mapuje katalogu `/admin/` na `admin/index.html` (ADR-0032, A-14).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

type HappyDomWindow = Window & { happyDOM: { setURL: (url: string) => void } }

const setUrl = (url: string): void => (window as unknown as HappyDomWindow).happyDOM.setURL(url)

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
  setUrl('http://localhost/')
})

describe('domyślna historia panelu', () => {
  it('daje zwykłe adresy bez #', async () => {
    const { router } = await import('../index')

    expect(router.resolve({ name: 'admin-login' }).href).not.toContain('#')
  })
})

describe('hash history panelu', () => {
  it('bazuje na /admin/index.html, a nie na katalogu /admin/', async () => {
    setUrl('http://localhost/admin/index.html')
    vi.stubEnv('VITE_ROUTER_MODE', 'hash')
    vi.resetModules()

    const { router } = await import('../index')

    // `#/...` jest względne wobec dokumentu, ale baza musi wskazywać plik,
    // a nie katalog `/admin/`, którego Cordova nie mapuje na index.html.
    expect(router.options.history.base).toBe('/admin/index.html#')
    expect(router.resolve({ name: 'admin-login' }).href).toBe('#/logowanie')
  })
})
