// @vitest-environment happy-dom
/**
 * Test dowodowy wspólnego setupu Vitest (T-01).
 *
 * Plik działa w środowisku happy-dom (dyrektywa powyżej), mimo że projekt
 * `unit` ma środowisko node — reset stanu przeglądarki wymaga DOM.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { resetBrowserState } from '../vitest.setup.js'

describe('resetBrowserState', () => {
  it('czyści localStorage', async () => {
    localStorage.setItem('ordynariat:test', 'sekret')

    await resetBrowserState()

    expect(localStorage.getItem('ordynariat:test')).toBeNull()
  })

  it('czyści sessionStorage', async () => {
    sessionStorage.setItem('ordynariat:test', 'sekret')

    await resetBrowserState()

    expect(sessionStorage.getItem('ordynariat:test')).toBeNull()
  })

  it('usuwa ciasteczka', async () => {
    document.cookie = 'ordynariat_test=1; path=/'

    await resetBrowserState()

    expect(document.cookie).toBe('')
  })

  it('usuwa każdą bazę zgłoszoną przez indexedDB.databases()', async () => {
    const deleteDatabase = vi.fn((_nazwa: string) => {
      const zadanie = {}
      // Prawdziwe IDBOpenDBRequest zgłasza onsuccess asynchronicznie.
      queueMicrotask(() => (zadanie as { onsuccess?: () => void }).onsuccess?.())
      return zadanie as unknown as IDBOpenDBRequest
    })
    const fakeIndexedDB = {
      databases: async () => [{ name: 'baza-a' }, { name: 'baza-b' }, {}],
      deleteDatabase,
    }
    Object.defineProperty(window, 'indexedDB', {
      value: fakeIndexedDB,
      writable: true,
      configurable: true,
    })

    try {
      await resetBrowserState()

      expect(deleteDatabase).toHaveBeenCalledTimes(2)
      expect(deleteDatabase).toHaveBeenCalledWith('baza-a')
      expect(deleteDatabase).toHaveBeenCalledWith('baza-b')
    } finally {
      // happy-dom nie ma własnego indexedDB — usuwamy atrapę, żeby nie
      // wpływała na kolejne testy (beforeEach woła resetBrowserState()).
      Reflect.deleteProperty(window, 'indexedDB')
    }
  })
})

describe('window.matchMedia', () => {
  it('zwraca obiekt z wymaganymi metodami', () => {
    const wynik = window.matchMedia('(max-width: 600px)')

    expect(wynik.matches).toBe(false)
    expect(wynik.media).toBe('(max-width: 600px)')
    for (const metoda of [
      'addEventListener',
      'removeEventListener',
      'addListener',
      'removeListener',
      'dispatchEvent',
    ] as const) {
      expect(typeof wynik[metoda]).toBe('function')
    }
  })
})

describe('konfiguracja root (T-01)', () => {
  it('vitest.config.ts nie zawiera wzorca obejmującego legacy/ w include', () => {
    // Testy unit startują z katalogu root repo (npm run test).
    const sciezka = path.join(process.cwd(), 'vitest.config.ts')
    const tresc = readFileSync(sciezka, 'utf-8')

    const linieInclude = tresc.split('\n').filter((linia) => linia.includes('include'))
    expect(linieInclude.length).toBeGreaterThan(0)
    for (const linia of linieInclude) {
      expect(linia).not.toContain('legacy')
    }
  })
})
