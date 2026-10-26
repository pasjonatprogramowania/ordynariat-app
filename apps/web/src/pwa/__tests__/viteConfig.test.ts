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

describe('konfiguracja PWA', () => {
  it('używa trybu prompt i nie przełącza się na autoUpdate', () => {
    expect(config()).toContain("registerType: 'prompt'")
    expect(config()).not.toMatch(/registerType\s*:\s*['"]autoUpdate['"]/)
    expect(config()).not.toMatch(/skipWaiting\s*:\s*true/)
    expect(config()).not.toMatch(/clientsClaim\s*:\s*true/)
  })

  it('rejestrację zostawia własnemu modułowi, nie wstrzykuje skryptu', () => {
    expect(config()).toContain('injectRegister: false')
    expect(config()).toContain('devOptions: { enabled: false }')
  })

  it('odpina API od navigateFallback i czyści stare cache', () => {
    expect(config()).toContain('navigateFallbackDenylist')
    expect(config()).toContain('cleanupOutdatedCaches: true')
  })

  it('bierze strategie API z runtimeCaching.ts (jedno źródło prawdy)', () => {
    expect(config()).toContain('runtimeCachingOptions')
    expect(config()).toContain("from './src/pwa/runtimeCaching'")
  })
})
