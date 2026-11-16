import { beforeEach, describe, expect, it, vi } from 'vitest'
import { COLLECTIONS } from '@ordynariat/shared'
import {
  cacheKey,
  cachedResult,
  cachedResultOnce,
  clearCache,
  readCache,
  staleWhileRevalidate,
  ttlFor,
  writeCache,
} from './cache.js'
import { fail, ok } from './result.js'

describe('cache', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('buduje klucz z wersją schematu i aplikacją', () => {
    expect(cacheKey('songs', 'p1')).toBe('ordynariat:web:cache:v4:songs:p1')
    expect(cacheKey('songs', 'p1', 'admin')).toBe('ordynariat:admin:cache:v4:songs:p1')
  })

  it('zapisuje i odczytuje wpis', () => {
    writeCache(cacheKey('demo'), [1, 2, 3])
    expect(readCache<number[]>(cacheKey('demo'))?.data).toEqual([1, 2, 3])
  })

  it('zwraca dane z cache natychmiast i odświeża je w tle', async () => {
    writeCache(cacheKey('demo'), ['stare'])
    const fetcher = vi.fn().mockResolvedValue(['nowe'])
    const data = await staleWhileRevalidate(cacheKey('demo'), fetcher, ['fallback'])
    expect(data).toEqual(['stare'])
    await vi.waitFor(() => expect(readCache<string[]>(cacheKey('demo'))?.data).toEqual(['nowe']))
  })

  it('gdy brak cache, zwraca dane z API', async () => {
    const fetcher = vi.fn().mockResolvedValue(['z API'])
    const data = await staleWhileRevalidate(cacheKey('demo'), fetcher, ['fallback'])
    expect(data).toEqual(['z API'])
  })

  it('gdy API zawiedzie, zwraca fallback', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('offline'))
    const data = await staleWhileRevalidate(cacheKey('demo'), fetcher, ['fallback'])
    expect(data).toEqual(['fallback'])
  })

  it('wygasły wpis nie jest czytany', () => {
    const key = cacheKey('demo')
    writeCache(key, ['stare'])
    localStorage.setItem(
      key,
      JSON.stringify({ data: ['stare'], updatedAt: Date.now() - 10 * 24 * 60 * 60 * 1000 }),
    )

    expect(readCache(key)).toBeNull()
  })

  it('cachedResultOnce nie odświeża w tle - druga strona bez sieci', async () => {
    const fetcher = vi.fn().mockResolvedValue(ok([1, 2]))
    const first = await cachedResultOnce('songs', 'p1:p1:n30', fetcher)
    const second = await cachedResultOnce('songs', 'p1:p1:n30', fetcher)

    expect(first).toEqual(ok([1, 2]))
    expect(second).toEqual(ok([1, 2]))
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('po TTL zwraca wygasły wpis jako stale, gdy sieć zawiedzie', async () => {
    const key = cacheKey('songs', 'p1')
    writeCache(key, ['ostatnia kopia'])
    localStorage.setItem(
      key,
      JSON.stringify({ data: ['ostatnia kopia'], updatedAt: Date.now() - 10 * 24 * 60 * 60 * 1000 }),
    )
    const offline = fail({ kind: 'network', message: 'Brak sieci', retryable: true })

    const result = await cachedResult('songs', 'p1', async () => offline)

    expect(result).toEqual({ ok: true, data: ['ostatnia kopia'], stale: true })
  })

  it('po TTL bez kopii w cache nadal zwraca błąd sieci', async () => {
    const offline = fail({ kind: 'network', message: 'Brak sieci', retryable: true })

    const result = await cachedResult('songs', 'brak', async () => offline)

    expect(result).toEqual(offline)
  })

  it('błąd trwały (403) nie jest maskowany wygasłym cache', async () => {
    const key = cacheKey('songs', 'p1')
    localStorage.setItem(
      key,
      JSON.stringify({ data: ['stare'], updatedAt: Date.now() - 10 * 24 * 60 * 60 * 1000 }),
    )
    const forbidden = fail({ kind: 'forbidden', message: 'Brak dostępu', retryable: false })

    const result = await cachedResult('songs', 'p1', async () => forbidden)

    expect(result).toEqual(forbidden)
  })

  it('fresh pomija świeży cache i zapisuje nowe dane', async () => {
    const key = cacheKey('songs', 'p1')
    writeCache(key, ['stare'])
    const fetcher = vi.fn().mockResolvedValue(ok(['nowe']))

    const result = await cachedResult('songs', 'p1', fetcher, 'web', { fresh: true })

    expect(result).toEqual(ok(['nowe']))
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(readCache<string[]>(key)?.data).toEqual(['nowe'])
  })

  it('fresh przy błędzie sieci wraca do zapisanej kopii jako stale', async () => {
    const key = cacheKey('songs', 'p1')
    writeCache(key, ['ostatnia kopia'])
    const offline = fail({ kind: 'network', message: 'Brak sieci', retryable: true })

    const result = await cachedResult('songs', 'p1', async () => offline, 'web', { fresh: true })

    expect(result).toEqual({ ok: true, data: ['ostatnia kopia'], stale: true })
  })

  it('czyszczenie kasuje wpisy cache pielgrzyma', () => {
    writeCache(cacheKey('songs', 'p1'), ['a'])
    writeCache(cacheKey('events', 'p1'), ['b'])

    clearCache()

    expect(Object.keys(localStorage)).toHaveLength(0)
  })

  it('aktualnosci i dokumenty maja krotki TTL - zmieniaja sie w trakcie pielgrzymki', () => {
    expect(ttlFor(COLLECTIONS.news)).toBeLessThanOrEqual(15 * 60 * 1000)
    expect(ttlFor(COLLECTIONS.pilgrimageDocuments)).toBeLessThanOrEqual(15 * 60 * 1000)
    // Tresc statyczna (plan, pieśni) moze leżec w cache dlużej.
    expect(ttlFor(COLLECTIONS.songs)).toBeGreaterThan(ttlFor(COLLECTIONS.news))
  })

  it('clearCache panelu nie usuwa cache pielgrzyma', () => {
    writeCache(cacheKey('plan_days', 'p1', 'web'), ['plan'])
    writeCache(cacheKey('plan_days', 'p1', 'admin'), ['panel'])

    clearCache({ namespace: 'admin' })

    expect(readCache<string[]>(cacheKey('plan_days', 'p1', 'web'))?.data).toEqual(['plan'])
    expect(readCache<string[]>(cacheKey('plan_days', 'p1', 'admin'))).toBeNull()
  })
})
