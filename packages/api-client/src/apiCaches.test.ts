import { afterEach, describe, expect, it, vi } from 'vitest'
import { API_CACHE_PREFIX, clearApiCaches } from './apiCaches.js'

/** Atrapa Cache Storage z nazwami, które faktycznie da się usunąć. */
const stubCacheStorage = (names: readonly string[]) => {
  const remaining = new Set(names)
  const keys = vi.fn(async () => [...remaining])
  const remove = vi.fn(async (name: string) => remaining.delete(name))
  vi.stubGlobal('caches', { keys, delete: remove })
  return { keys, remove, remaining: () => [...remaining] }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('clearApiCaches - wylogowanie (issue #251)', () => {
  it('usuwa wszystkie cache API, ale zostawia precache i fonty', async () => {
    const { remove, remaining } = stubCacheStorage([
      `${API_CACHE_PREFIX}v1`,
      `${API_CACHE_PREFIX}v2`,
      'workbox-precache-v2',
      'ordynariat-fonts-v1',
    ])

    await clearApiCaches()

    expect(remove).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenCalledWith(`${API_CACHE_PREFIX}v1`)
    expect(remove).toHaveBeenCalledWith(`${API_CACHE_PREFIX}v2`)
    expect(remaining()).toEqual(['workbox-precache-v2', 'ordynariat-fonts-v1'])
  })

  it('nie usuwa niczego, gdy brak cache API', async () => {
    const { remove } = stubCacheStorage(['workbox-precache-v2', 'ordynariat-fonts-v1'])

    await clearApiCaches()

    expect(remove).not.toHaveBeenCalled()
  })

  it('NEGATYWNY: brak Cache Storage nie rzuca wyjątku', async () => {
    vi.stubGlobal('caches', undefined)

    await expect(clearApiCaches()).resolves.toBeUndefined()
  })

  it('NEGATYWNY: błąd odczytu Cache Storage nie rzuca wyjątku', async () => {
    const remove = vi.fn(async () => false)
    vi.stubGlobal('caches', {
      keys: vi.fn(async () => {
        throw new Error('SecurityError')
      }),
      delete: remove,
    })

    await expect(clearApiCaches()).resolves.toBeUndefined()
    expect(remove).not.toHaveBeenCalled()
  })
})
