/**
 * S-12 (#290): build produkcyjny panelu bez `VITE_PB_URL` nie startuje (jak aplikacja pielgrzyma),
 * zamiast po cichu kierować logowanie OTP na `http://localhost:8090`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('adminSession: adres API', () => {
  it('build produkcyjny bez VITE_PB_URL rzuca błąd przy starcie', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_PB_URL', '')
    vi.stubEnv('DEV', false)
    await expect(import('../adminSession')).rejects.toThrow('Brak VITE_PB_URL w buildzie produkcyjnym')
  })

  it('development bez VITE_PB_URL korzysta z lokalnego API', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_PB_URL', '')
    vi.stubEnv('DEV', true)
    const mod = await import('../adminSession')
    expect(mod.adminClient.url).toBe('http://localhost:8090')
  })
})
