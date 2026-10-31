import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Działa i przy uruchomieniu z katalogu pakietu, i z root runnera Vitest.
const webRoot = (): string => {
  for (const start of [process.cwd(), join(process.cwd(), 'apps', 'web')]) {
    let dir = start
    while (dir !== dirname(dir)) {
      if (existsSync(join(dir, 'vite.config.ts'))) return dir
      dir = dirname(dir)
    }
  }
  return process.cwd()
}

const config = (): string => readFileSync(join(webRoot(), 'vite.config.ts'), 'utf8')
const swSource = (): string => readFileSync(join(webRoot(), 'src', 'pwa', 'sw.ts'), 'utf8')

describe('konfiguracja PWA', () => {
  it('aktualizuje PWA w tle bez pytania użytkownika (ADR-0021)', () => {
    expect(config()).toContain("registerType: 'autoUpdate'")
    expect(swSource()).toContain('skipWaiting')
    expect(swSource()).toContain('clients.claim')
  })

  it('rejestrację zostawia własnemu modułowi, nie wstrzykuje skryptu', () => {
    expect(config()).toContain('injectRegister: false')
    expect(config()).toContain('devOptions: { enabled: false }')
  })

  it('używa injectManifest z własnym źródłem service workera', () => {
    expect(config()).toContain("strategies: 'injectManifest'")
    expect(config()).toContain("srcDir: 'src/pwa'")
    expect(config()).toContain("filename: 'sw.ts'")
    expect(config()).toContain('injectManifest')
    expect(config()).toContain('globPatterns')
    expect(config()).not.toContain("strategies: 'generateSW'")
  })

  it('nie generuje workboxa z konfiguracji - strategie żyją w sw.ts', () => {
    expect(config()).not.toContain('runtimeCaching')
    expect(config()).not.toContain('workbox:')
    expect(config()).not.toContain('cleanupOutdatedCaches')
    expect(swSource()).toContain('runtimeCachingOptions')
    expect(swSource()).toContain('cleanupOutdatedCaches')
    expect(swSource()).toContain('precacheAndRoute')
  })
})
