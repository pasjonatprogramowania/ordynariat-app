import { describe, expect, it, vi } from 'vitest'
import { createResumableFetch, type PartialStore } from '../resumableFetch'

const URL_A = 'https://huggingface.co/org/model/resolve/main/onnx/model.onnx'
const FILE = new Uint8Array(Array.from({ length: 10 }, (_, i) => i))

/** Magazyn częściowych plików w pamięci zamiast Cache API. */
function memoryStore(): PartialStore & { data: Map<string, Response> } {
  const data = new Map<string, Response>()
  return {
    data,
    match: async (url) => data.get(url)?.clone(),
    put: async (url, res) => void data.set(url, res),
    delete: async (url) => data.delete(url),
  }
}

/** Serwer z obsługą Range; `breakAfter` zrywa połączenie po tylu bajtach. */
function fakeServer(opts: { etag?: string; breakAfter?: number; range?: boolean } = {}) {
  const calls: Array<string | null> = []
  const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('Range')
    calls.push(range)
    const start = range && opts.range !== false ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0
    const bytes = FILE.slice(start)
    const limit = opts.breakAfter
    opts.breakAfter = undefined // zrywamy tylko pierwsze połączenie
    // Po jednym bajcie na odczyt, żeby sprawdzać granice segmentów.
    let offset = 0
    const end = limit ?? bytes.length
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (offset < end) {
          c.enqueue(bytes.slice(offset, offset + 1))
          offset += 1
        } else if (limit === undefined) c.close()
        else c.error(new TypeError('Failed to fetch'))
      },
    })
    const headers = new Headers({ 'content-length': String(bytes.length) })
    if (opts.etag) headers.set('etag', opts.etag)
    return new Response(body, { status: start > 0 ? 206 : 200, headers })
  })
  return { fetchFn, calls }
}

const read = async (res: Response) => new Uint8Array(await res.arrayBuffer())

describe('createResumableFetch (ADR-0074 pkt 7)', () => {
  it('po zerwaniu w połowie dociąga resztę przez Range i składa cały plik', async () => {
    const store = memoryStore()
    const server = fakeServer({ etag: '"v1"', breakAfter: 4 })
    const fetchFn = createResumableFetch(server.fetchFn, store)

    await expect(read(await fetchFn(URL_A))).rejects.toThrow()
    expect(store.data.size).toBeGreaterThan(0)

    const res = await fetchFn(URL_A)
    expect(server.calls.at(-1)).toBe('bytes=4-')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-length')).toBe('10')
    expect(await read(res)).toEqual(FILE)
    expect(store.data.size).toBe(0)
  })

  it('inny ETag przy wznowieniu: odrzuca kawałek i pobiera plik od zera', async () => {
    const store = memoryStore()
    await createResumableFetch(
      fakeServer({ etag: '"v1"', breakAfter: 4 }).fetchFn,
      store,
    )(URL_A)
      .then(read)
      .catch(() => undefined)
    const server = fakeServer({ etag: '"v2"' })
    const res = await createResumableFetch(server.fetchFn, store)(URL_A)
    expect(server.calls).toEqual(['bytes=4-', null])
    expect(await read(res)).toEqual(FILE)
  })

  it('serwer bez Range (200 na żądanie zakresu): pełny plik, bez sklejania', async () => {
    const store = memoryStore()
    await createResumableFetch(
      fakeServer({ etag: '"v1"', breakAfter: 4 }).fetchFn,
      store,
    )(URL_A)
      .then(read)
      .catch(() => undefined)
    const res = await createResumableFetch(fakeServer({ etag: '"v1"', range: false }).fetchFn, store)(URL_A)
    expect(await read(res)).toEqual(FILE)
  })

  it('bez ETag nie zapisuje kawałka (nie da się bezpiecznie wznowić)', async () => {
    const store = memoryStore()
    await createResumableFetch(
      fakeServer({ breakAfter: 4 }).fetchFn,
      store,
    )(URL_A)
      .then(read)
      .catch(() => undefined)
    expect(store.data.size).toBe(0)
  })

  it('adresy spoza serwera modeli idą bez zmian', async () => {
    const server = fakeServer()
    const store = memoryStore()
    await createResumableFetch(server.fetchFn, store)('https://example.org/a.wasm')
    expect(server.fetchFn).toHaveBeenCalledWith('https://example.org/a.wasm', undefined)
  })

  it('zapisuje plik segmentami w trakcie, nie trzyma całości w pamięci, i wznawia z segmentów', async () => {
    const store = memoryStore()
    const server = fakeServer({ etag: '"v1"', breakAfter: 7 })
    const fetchFn = createResumableFetch(server.fetchFn, store, { segmentBytes: 3 })
    await expect(read(await fetchFn(URL_A))).rejects.toThrow()
    // 7 bajtów = segmenty 3 + 3 + reszta 1.
    expect([...store.data.keys()].filter((k) => k.startsWith(URL_A)).length).toBe(3)

    const res = await fetchFn(URL_A)
    expect(server.calls.at(-1)).toBe('bytes=7-')
    expect(await read(res)).toEqual(FILE)
    expect(store.data.size).toBe(0)
  })

  it('błąd zapisu kawałka nie zasłania błędu sieci', async () => {
    const store = memoryStore()
    store.put = async () => {
      throw new DOMException('pełny dysk', 'QuotaExceededError')
    }
    const fetchFn = createResumableFetch(fakeServer({ etag: '"v1"', breakAfter: 4 }).fetchFn, store)
    await expect(read(await fetchFn(URL_A))).rejects.toThrow('Failed to fetch')
  })

  it('nieczytelny magazyn kawałków: zwykłe pełne pobranie', async () => {
    const store = memoryStore()
    store.match = async () => {
      throw new Error('cache usunięty')
    }
    const server = fakeServer({ etag: '"v1"' })
    const res = await createResumableFetch(server.fetchFn, store)(URL_A)
    expect(server.calls).toEqual([null])
    expect(await read(res)).toEqual(FILE)
  })

  it('stary segment ze złym offsetem jest pomijany (review r2)', async () => {
    const store = memoryStore()
    const seg = (bytes: number[], offset: number) =>
      new Response(new Uint8Array(bytes), {
        headers: {
          'x-partial-etag': '"v1"',
          'x-partial-length': String(bytes.length),
          'x-partial-offset': String(offset),
        },
      })
    store.data.set(`${URL_A}?x-partial=0`, seg([0, 1], 0))
    // Pozostałość po starej próbie: ten sam ETag, ale zaczynała się od bajtu 5, nie 2.
    store.data.set(`${URL_A}?x-partial=1`, seg([5], 5))
    const server = fakeServer({ etag: '"v1"' })
    const res = await createResumableFetch(server.fetchFn, store)(URL_A)
    expect(server.calls).toEqual(['bytes=2-'])
    expect(await read(res)).toEqual(FILE)
  })

  it('serwer odrzuca zakres (416): pobranie od zera bez błędu (review r2)', async () => {
    const store = memoryStore()
    await read(
      await createResumableFetch(fakeServer({ etag: '"v1"', breakAfter: 4 }).fetchFn, store)(URL_A),
    ).catch(() => undefined)
    const calls: Array<string | null> = []
    const base = async (_i: RequestInfo | URL, init?: RequestInit) => {
      const range = new Headers(init?.headers).get('Range')
      calls.push(range)
      return range ? new Response(null, { status: 416 }) : new Response(FILE, { headers: { etag: '"v1"' } })
    }
    const res = await createResumableFetch(base, store)(URL_A)
    expect(calls).toEqual(['bytes=4-', null])
    expect(await read(res)).toEqual(FILE)
  })
})
