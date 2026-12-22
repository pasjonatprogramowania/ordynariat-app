import { describe, expect, it } from 'vitest'
import {
  AUTH_API_PATTERN,
  CACHEABLE_API_PATTERN,
  CACHE_NAMES,
  CACHEABLE_COLLECTIONS,
  PERSONAL_API_PATTERN,
  PERSONAL_COLLECTIONS,
  runtimeCachingOptions,
  noStoreApiRequest,
} from '../runtimeCaching'

const API_BASE = 'https://api.example.org'

const matches = (pattern: RegExp | string, path: string): boolean =>
  typeof pattern === 'string' ? path.startsWith(pattern) : pattern.test(path)

const regexPatterns = runtimeCachingOptions
  .filter((rule) => rule.method === undefined)
  .map((rule) => rule.urlPattern)
  .filter((pattern): pattern is RegExp => pattern instanceof RegExp)

describe('runtimeCaching', () => {
  it('dane konfiguracyjne idą przez NetworkFirst z limitem 2 s', () => {
    const rule = runtimeCachingOptions.find((entry) => entry.urlPattern === CACHEABLE_API_PATTERN)

    expect(rule?.handler).toBe('NetworkFirst')
    expect(rule?.options?.networkTimeoutSeconds).toBe(2)
    expect(rule?.options?.cacheName).toBe(CACHE_NAMES.api)
    expect(rule?.options?.cacheableResponse).toEqual({ statuses: [200] })
    expect(matches(CACHEABLE_API_PATTERN, `${API_BASE}/api/collections/songs/records`)).toBe(true)
  })

  it('żądanie z cache: no-store do cache’owalnej kolekcji omija cache (ADR-0117)', () => {
    const rule = runtimeCachingOptions.find(
      (entry) => typeof entry.urlPattern === 'function' && entry.handler === 'NetworkOnly',
    )
    expect(rule).toBeDefined()
    const cacheableRule = runtimeCachingOptions.find((entry) => entry.urlPattern === CACHEABLE_API_PATTERN)
    expect(cacheableRule).toBeDefined()
    expect(runtimeCachingOptions.indexOf(rule!)).toBeLessThan(runtimeCachingOptions.indexOf(cacheableRule!))

    const url = new URL(`${API_BASE}/api/collections/pilgrimages/records/p1`)
    // Podpięcie reguły: właściwe pole żądania, nie tylko sama funkcja pomocnicza.
    const urlPattern = rule!.urlPattern as (options: { url: URL; request: { cache: string } }) => boolean
    expect(urlPattern({ url, request: { cache: 'no-store' } })).toBe(true)
    expect(urlPattern({ url, request: { cache: 'default' } })).toBe(false)
    expect(noStoreApiRequest(url, 'no-store')).toBe(true)
    expect(noStoreApiRequest(url, 'default')).toBe(false)
    expect(noStoreApiRequest(new URL(`${API_BASE}/api/collections/songs/records`), 'no-store')).toBe(true)
  })

  it('kolekcje z danymi osobowymi są wyłącznie NetworkOnly', () => {
    const personalRules = runtimeCachingOptions.filter((entry) => entry.urlPattern === PERSONAL_API_PATTERN)

    expect(personalRules).toHaveLength(1)
    expect(personalRules[0]?.handler).toBe('NetworkOnly')

    for (const collection of PERSONAL_COLLECTIONS) {
      const path = `${API_BASE}/api/collections/${collection}/records`
      expect(matches(PERSONAL_API_PATTERN, path)).toBe(true)
      expect(matches(CACHEABLE_API_PATTERN, path)).toBe(false)
    }
  })

  it('ścieżki uwierzytelniania (OTP) nigdy nie trafiają do cache', () => {
    const authRule = runtimeCachingOptions.find((entry) => entry.urlPattern === AUTH_API_PATTERN)

    expect(authRule?.handler).toBe('NetworkOnly')
    expect(matches(AUTH_API_PATTERN, `${API_BASE}/api/collections/users/request-otp`)).toBe(true)
    expect(matches(AUTH_API_PATTERN, `${API_BASE}/api/collections/users/auth-with-otp`)).toBe(true)
    expect(matches(AUTH_API_PATTERN, `${API_BASE}/api/collections/users/auth-refresh`)).toBe(true)
  })

  it('każda metoda zapisująca ma jawną regułę NetworkOnly', () => {
    const writeRules = runtimeCachingOptions.filter((entry) => entry.method !== undefined)

    expect(writeRules.map((entry) => entry.method).sort()).toEqual(['DELETE', 'PATCH', 'POST', 'PUT'].sort())
    expect(writeRules.every((entry) => entry.handler === 'NetworkOnly')).toBe(true)
  })

  it('nie ma catch-all dla /api/ ani CacheFirst dla żądań API', () => {
    expect(regexPatterns.some((pattern) => pattern.source === '.*')).toBe(false)
    expect(regexPatterns.some((pattern) => pattern.test(`${API_BASE}/api/collections/unknown/records`))).toBe(
      false,
    )

    const cacheFirstForApi = runtimeCachingOptions.filter(
      (entry) =>
        entry.handler === 'CacheFirst' &&
        entry.urlPattern instanceof RegExp &&
        entry.urlPattern.test(`${API_BASE}/api/collections/songs/records`),
    )
    expect(cacheFirstForApi).toEqual([])
  })

  it('wszystkie kolekcje publiczne są cache’owalne, a żadna prywatna nie jest publiczna', () => {
    for (const collection of CACHEABLE_COLLECTIONS) {
      expect(matches(CACHEABLE_API_PATTERN, `/api/collections/${collection}/records`)).toBe(true)
    }
    for (const collection of PERSONAL_COLLECTIONS) {
      expect(CACHEABLE_COLLECTIONS).not.toContain(collection)
    }
  })

  it('audio nagrań idzie przez CacheFirst z zakresami Range we własnym cache (ADR-0069)', () => {
    const rule = runtimeCachingOptions.find(
      (entry) => entry.options?.cacheName === CACHE_NAMES.recordingsAudio,
    )

    expect(rule?.handler).toBe('CacheFirst')
    expect(rule?.options?.rangeRequests).toBe(true)
    expect(rule?.options?.expiration).toBeUndefined()
    expect(rule?.options?.cacheableResponse).toEqual({ statuses: [200] })
    expect(CACHE_NAMES.recordingsAudio).toBe('recordings-audio')
    if (!rule || !(rule.urlPattern instanceof RegExp)) throw new Error('brak reguły audio nagrań')
    expect(matches(rule.urlPattern, `${API_BASE}/api/files/recordings/r1/stacja-1.m4a`)).toBe(true)
  })

  it('oryginał nagrania (chroniony) i kolekcje metadanych nie trafiają do cache audio', () => {
    const rule = runtimeCachingOptions.find(
      (entry) => entry.options?.cacheName === CACHE_NAMES.recordingsAudio,
    )
    if (!rule || !(rule.urlPattern instanceof RegExp)) throw new Error('brak reguły audio nagrań')
    expect(matches(rule.urlPattern, `${API_BASE}/api/files/recording_sources/s1/original.wav`)).toBe(false)
    expect(matches(rule.urlPattern, `${API_BASE}/api/collections/recordings/records`)).toBe(false)
  })

  it('map_routes ma regułę cache, a wszystkie kolekcje czatu są NetworkOnly', () => {
    expect(CACHEABLE_COLLECTIONS).toContain('map_routes')
    for (const chatCol of [
      'chat_rooms',
      'chat_messages',
      'chat_reactions',
      'chat_polls',
      'chat_poll_votes',
      'chat_pins',
      'chat_room_prefs',
      'chat_push_outbox',
    ]) {
      expect(PERSONAL_COLLECTIONS).toContain(chatCol)
    }
  })
})
