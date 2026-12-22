import { afterEach, describe, expect, it, vi } from 'vitest'
import { PocketBaseClient } from '../client'
import { ApiError } from '../http'
import { LiveMassRepository } from './liveMassRepo'

afterEach(() => vi.restoreAllMocks())

const client = (): PocketBaseClient => new PocketBaseClient('http://127.0.0.1:8090', { token: 'jwt-user' })

describe('LiveMassRepository (ADR-0105)', () => {
  it('status zwraca live z serwera', async () => {
    const c = client()
    const get = vi.spyOn(c, 'get').mockResolvedValueOnce({ live: true })
    const res = await new LiveMassRepository(c).status()
    expect(get).toHaveBeenCalledWith('/api/ordynariat/live-mass/status')
    expect(res).toEqual({ ok: true, data: { live: true, mode: 'machine' } })
  })

  it('status przekazuje tryb voice, a nieznany traktuje jak machine', async () => {
    const c = client()
    vi.spyOn(c, 'get')
      .mockResolvedValueOnce({ live: true, mode: 'voice' })
      .mockResolvedValueOnce({ live: true, mode: 'inny' })
    const repo = new LiveMassRepository(c)
    expect(await repo.status()).toEqual({ ok: true, data: { live: true, mode: 'voice' } })
    expect(await repo.status()).toEqual({ ok: true, data: { live: true, mode: 'machine' } })
  })

  it('status traktuje brak pola jako brak transmisji', async () => {
    const c = client()
    vi.spyOn(c, 'get').mockResolvedValueOnce({})
    expect(await new LiveMassRepository(c).status()).toEqual({
      ok: true,
      data: { live: false, mode: 'machine' },
    })
  })

  it('ticket wysyła POST i zwraca adres strumienia', async () => {
    const c = client()
    const post = vi.spyOn(c, 'post').mockResolvedValueOnce({
      ticket: 't',
      streamUrl: '/live/msza.mp3?ticket=t',
      expiresAt: '2026-12-17T10:05:00.000Z',
    })
    const res = await new LiveMassRepository(c).ticket()
    expect(post).toHaveBeenCalledWith('/api/ordynariat/live-mass/ticket', {})
    expect(res.ok && res.data.streamUrl).toBe('/live/msza.mp3?ticket=t')
  })

  it('ticket zwraca błąd 401 dla gościa', async () => {
    const c = client()
    vi.spyOn(c, 'post').mockRejectedValueOnce(new ApiError('Zaloguj się', 401, 'unauthorized'))
    const res = await new LiveMassRepository(c).ticket()
    expect(res.ok).toBe(false)
  })
})

describe('LiveMassRepository.broadcasterToken (#663)', () => {
  it('wysyła POST i zwraca token, wygaśnięcie i punkt montowania', async () => {
    const c = client()
    const post = vi.spyOn(c, 'post').mockResolvedValueOnce({
      token: 'tok.sig',
      expiresAt: '2026-12-21T22:00:00.000Z',
      mount: '/msza.mp3',
    })
    const res = await new LiveMassRepository(c).broadcasterToken()
    expect(post).toHaveBeenCalledWith('/api/ordynariat/live-mass/broadcaster-token', {})
    expect(res).toEqual({
      ok: true,
      data: { token: 'tok.sig', expiresAt: '2026-12-21T22:00:00.000Z', mount: '/msza.mp3' },
    })
  })

  it('odrzuca odpowiedź bez tokenu (walidacja zod)', async () => {
    const c = client()
    vi.spyOn(c, 'post').mockResolvedValueOnce({ expiresAt: '2026-12-21T22:00:00.000Z', mount: '/msza.mp3' })
    const res = await new LiveMassRepository(c).broadcasterToken()
    expect(res.ok).toBe(false)
  })

  it.each([
    [403, 'forbidden'],
    [503, 'server'],
  ] as const)('przekazuje status %i serwera w błędzie', async (status, kind) => {
    const c = client()
    vi.spyOn(c, 'post').mockRejectedValueOnce(new ApiError('Błąd', status, kind))
    const res = await new LiveMassRepository(c).broadcasterToken()
    expect(res.ok).toBe(false)
    expect(!res.ok && res.error.status).toBe(status)
  })
})
