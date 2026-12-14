/**
 * Issue #186: PWA nie może cache'ować danych prywatnych.
 *
 * Test pilnuje dwóch rzeczy:
 * 1. reguły Workboxa klasyfikują każdą kolekcję wymagającą logowania jako NetworkOnly,
 * 2. wylogowanie usuwa cache API z Cache Storage, ale zostawia precache aplikacji.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AUTH_API_PATTERN,
  CACHEABLE_API_PATTERN,
  CACHEABLE_COLLECTIONS,
  PERSONAL_API_PATTERN,
  PERSONAL_COLLECTIONS,
  clearApiCaches,
  runtimeCachingOptions,
} from '../runtimeCaching'

const PUBLIC_COLLECTIONS = [
  'pilgrimages',
  'plan_days',
  'events',
  'songs',
  'prayers',
  'map_points',
  'map_routes',
  'groups',
  'news',
  'pilgrimage_documents',
] as const

const PRIVATE_COLLECTIONS = [
  'users',
  'people',
  'participants',
  'favorites',
  'user_points',
  'push_subscriptions',
  'consents',
  'email_messages',
  'access_logs',
  'data_requests',
] as const

const PRECACHE_NAME = 'workbox-precache-v2-https://app.example.org/'
const API_CACHE_NAME = 'ordynariat-api-v1'

const networkOnlyRule = (pattern: RegExp) =>
  runtimeCachingOptions.find((rule) => rule.urlPattern === pattern && rule.handler === 'NetworkOnly')

const mockCacheStorage = (names: string[]) => {
  const remaining = [...names]
  const storage = {
    keys: vi.fn(async () => [...remaining]),
    delete: vi.fn(async (name: string) => {
      const index = remaining.indexOf(name)
      if (index === -1) return false
      remaining.splice(index, 1)
      return true
    }),
  }
  ;(globalThis as unknown as Record<string, unknown>).caches = storage
  return { storage, remaining }
}

afterEach(() => {
  delete (globalThis as unknown as Record<string, unknown>).caches
})

describe('runtimeCaching - prywatność (issue #186)', () => {
  it('cache’uje wyłącznie kolekcje publiczne', () => {
    expect([...CACHEABLE_COLLECTIONS].sort()).toEqual([...PUBLIC_COLLECTIONS].sort())
  })

  it('każda kolekcja wymagająca logowania jest NetworkOnly i nie pasuje do cache', () => {
    const rule = networkOnlyRule(PERSONAL_API_PATTERN)

    expect(rule).toBeDefined()
    for (const collection of PRIVATE_COLLECTIONS) {
      const path = `https://api.example.org/api/collections/${collection}/records`
      expect(PERSONAL_COLLECTIONS).toContain(collection)
      expect(PERSONAL_API_PATTERN.test(path)).toBe(true)
      expect(CACHEABLE_API_PATTERN.test(path)).toBe(false)
    }
  })

  it('endpointy /api/ordynariat wymagające auth są NetworkOnly', () => {
    const rule = networkOnlyRule(AUTH_API_PATTERN)

    expect(rule).toBeDefined()
    for (const path of [
      '/api/ordynariat/profile',
      '/api/ordynariat/log-export',
      '/api/ordynariat/auth/logout-all',
      '/api/ordynariat/ical/link/p1',
    ]) {
      expect(AUTH_API_PATTERN.test(`https://api.example.org${path}`)).toBe(true)
    }
  })
})

describe('clearApiCaches - wylogowanie (issue #186)', () => {
  it('usuwa cache API, ale zostawia precache i fonty', async () => {
    const { storage, remaining } = mockCacheStorage([API_CACHE_NAME, PRECACHE_NAME, 'ordynariat-fonts-v1'])

    await clearApiCaches()

    expect(storage.delete).toHaveBeenCalledTimes(1)
    expect(storage.delete).toHaveBeenCalledWith(API_CACHE_NAME)
    expect(remaining).toEqual([PRECACHE_NAME, 'ordynariat-fonts-v1'])
  })

  it('NEGATYWNY: brak Cache Storage nie rzuca wyjątku', async () => {
    await expect(clearApiCaches()).resolves.toBeUndefined()
  })
})
