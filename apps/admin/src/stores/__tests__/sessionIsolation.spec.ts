/**
 * A-05: panel organizatora nie może wylogować pielgrzyma ani skasować jego cache.
 */
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminSessionStore } from '../adminSession'

const WEB_TOKEN = 'ordynariat:web:token'
const WEB_CACHE = 'ordynariat:web:cache:v2:plan_days:p1'
const ADMIN_TOKEN = 'ordynariat:admin:token'

const mockCacheStorage = (initial: string[]) => {
  const remaining = new Set(initial)
  const storage = {
    keys: vi.fn(async () => [...remaining]),
    delete: vi.fn(async (name: string) => remaining.delete(name)),
  }
  vi.stubGlobal('caches', storage)
  return { storage, remaining: () => [...remaining] }
}

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sesja panelu vs pielgrzym', () => {
  it('wylogowanie panelu nie usuwa sesji ani cache pielgrzyma', () => {
    localStorage.setItem(WEB_TOKEN, 'token-pielgrzyma')
    localStorage.setItem(WEB_CACHE, '{"data":[],"updatedAt":1}')
    localStorage.setItem(ADMIN_TOKEN, 'token-organizatora')
    const session = useAdminSessionStore()
    session.restore()

    session.logout()

    expect(localStorage.getItem(WEB_TOKEN)).toBe('token-pielgrzyma')
    expect(localStorage.getItem(WEB_CACHE)).not.toBeNull()
    expect(localStorage.getItem(ADMIN_TOKEN)).toBeNull()
  })

  it('wylogowanie panelu usuwa Cache Storage API (ordynariat-api-*), ale zachowuje precache, fonty i sesję pielgrzyma', async () => {
    localStorage.setItem(WEB_TOKEN, 'token-pielgrzyma')
    localStorage.setItem(WEB_CACHE, '{"data":[],"updatedAt":1}')
    localStorage.setItem(ADMIN_TOKEN, 'token-organizatora')
    const { storage, remaining } = mockCacheStorage([
      'ordynariat-api-v1',
      'ordynariat-api-v2',
      'workbox-precache-v2',
      'ordynariat-fonts-v1',
    ])
    const session = useAdminSessionStore()
    session.restore()

    session.logout()

    await vi.waitFor(() => {
      expect(storage.delete).toHaveBeenCalledTimes(2)
    })
    expect(storage.delete).toHaveBeenCalledWith('ordynariat-api-v1')
    expect(storage.delete).toHaveBeenCalledWith('ordynariat-api-v2')
    expect(remaining()).toEqual(['workbox-precache-v2', 'ordynariat-fonts-v1'])
    expect(localStorage.getItem(WEB_TOKEN)).toBe('token-pielgrzyma')
    expect(localStorage.getItem(WEB_CACHE)).not.toBeNull()
  })

  it('NEGATYWNY: wylogowanie panelu nie rzuca wyjątku przy braku Cache Storage', () => {
    vi.stubGlobal('caches', undefined)
    localStorage.setItem(ADMIN_TOKEN, 'token-organizatora')
    const session = useAdminSessionStore()
    session.restore()

    expect(() => session.logout()).not.toThrow()
    expect(localStorage.getItem(ADMIN_TOKEN)).toBeNull()
  })
})
