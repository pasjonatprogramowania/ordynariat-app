// Pobieranie nagrań do trybu offline (ADR-0069): cache `recordings-audio` przez Cache API.
// Cache, fetch i storage są atrapami wstrzykiwanymi przez `deps`, więc test nie dotyka przeglądarki.
import { describe, expect, it, vi } from 'vitest'
import {
  DownloadError,
  RECORDINGS_CACHE,
  downloadRecording,
  ensureRoomFor,
  isAvailableOffline,
  recordingsUsage,
  removeRecording,
  requestPersistence,
} from '../offlineDownloads'

const url = '/api/files/recordings/r1/stacja-1.m4a'

class FakeCache {
  store = new Map<string, Response>()
  async match(key: string) {
    return this.store.get(key)?.clone()
  }
  async keys() {
    return [...this.store.keys()]
  }
  async put(key: string, response: Response) {
    this.store.set(key, response)
  }
  async delete(key: string) {
    return this.store.delete(key)
  }
}

function fakeDeps(overrides: Partial<Parameters<typeof downloadRecording>[2]> = {}) {
  const cache = new FakeCache()
  const cacheStorage = {
    open: vi.fn(async (name: string) => {
      expect(name).toBe(RECORDINGS_CACHE)
      return cache
    }),
  }
  return { cache, deps: { cacheStorage: cacheStorage as unknown as CacheStorage, ...overrides } }
}

function bodyResponse(chunks: Uint8Array[], contentLength: number) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { 'content-length': String(contentLength) } })
}

describe('offlineDownloads', () => {
  it('isAvailableOffline: false przed pobraniem, true po pobraniu', async () => {
    const { deps } = fakeDeps({
      fetchImpl: async () => bodyResponse([new Uint8Array([1, 2, 3])], 3),
    })
    expect(await isAvailableOffline(url, deps)).toBe(false)
    await downloadRecording(url, {}, deps)
    expect(await isAvailableOffline(url, deps)).toBe(true)
  })

  it('downloadRecording zapisuje pełną odpowiedź 200 i raportuje postęp do 1', async () => {
    const onProgress = vi.fn()
    const { cache, deps } = fakeDeps({
      fetchImpl: async () =>
        bodyResponse([new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6]), new Uint8Array([7, 8, 9])], 9),
    })
    await downloadRecording(url, { onProgress }, deps)

    const stored = cache.store.get(url)
    expect(stored?.status).toBe(200)
    expect((await stored!.arrayBuffer()).byteLength).toBe(9)
    const ratios = onProgress.mock.calls.map((call) => call[0] as number)
    expect(ratios.length).toBeGreaterThan(0)
    expect(ratios[ratios.length - 1]).toBe(1)
    expect([...ratios].sort((a, b) => a - b)).toEqual(ratios)
  })

  it('downloadRecording nie raportuje postępu powyżej 1, gdy treść jest dłuższa niż content-length', async () => {
    const onProgress = vi.fn()
    const { deps } = fakeDeps({
      fetchImpl: async () => bodyResponse([new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])], 3),
    })
    await downloadRecording(url, { onProgress }, deps)

    const ratios = onProgress.mock.calls.map((call) => call[0] as number)
    expect(Math.max(...ratios)).toBeLessThanOrEqual(1)
  })

  it('downloadRecording przy błędzie HTTP rzuca DownloadError i nic nie zapisuje', async () => {
    const { cache, deps } = fakeDeps({
      fetchImpl: async () => new Response('nie ma', { status: 404 }),
    })
    await expect(downloadRecording(url, {}, deps)).rejects.toBeInstanceOf(DownloadError)
    expect(cache.store.size).toBe(0)
  })

  it('downloadRecording przerwany przez AbortSignal nie zostawia wpisu w cache', async () => {
    const controller = new AbortController()
    const { cache, deps } = fakeDeps({
      fetchImpl: async () => {
        controller.abort()
        return bodyResponse([new Uint8Array([1])], 1)
      },
    })
    await expect(downloadRecording(url, { signal: controller.signal }, deps)).rejects.toThrow()
    expect(cache.store.size).toBe(0)
  })

  it('removeRecording usuwa wpis: true za pierwszym razem, false za drugim', async () => {
    const { deps } = fakeDeps({
      fetchImpl: async () => bodyResponse([new Uint8Array([1])], 1),
    })
    await downloadRecording(url, {}, deps)
    expect(await removeRecording(url, deps)).toBe(true)
    expect(await removeRecording(url, deps)).toBe(false)
    expect(await isAvailableOffline(url, deps)).toBe(false)
  })

  it('ensureRoomFor: false gdy wolnego miejsca brakuje, true gdy wystarcza', async () => {
    const tight = {
      storage: { estimate: async () => ({ quota: 1000, usage: 990 }) },
    }
    const roomy = {
      storage: { estimate: async () => ({ quota: 10_000_000, usage: 1000 }) },
    }
    expect(await ensureRoomFor(50, tight as never)).toBe(false)
    expect(await ensureRoomFor(50, roomy as never)).toBe(true)
  })

  it('requestPersistence zwraca wynik navigator.storage.persist, a false bez API', async () => {
    expect(await requestPersistence({ storage: { persist: async () => true } } as never)).toBe(true)
    expect(await requestPersistence({ storage: undefined } as never)).toBe(false)
  })

  it('recordingsUsage sumuje content-length wpisów cache, a nie cały magazyn', async () => {
    const { deps } = fakeDeps({
      fetchImpl: async () => bodyResponse([new Uint8Array([1, 2, 3, 4, 5, 6])], 6),
    })
    expect(await recordingsUsage(deps)).toBe(0)
    await downloadRecording(url, {}, deps)
    await downloadRecording(url + '-2', {}, deps)
    expect(await recordingsUsage(deps)).toBe(12)
  })
})
