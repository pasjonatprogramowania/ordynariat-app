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
    let sent = false
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        if (sent) {
          // Drugi odczyt po kawałku: zerwane połączenie albo koniec pliku.
          if (limit === undefined) c.close()
          else c.error(new TypeError('Failed to fetch'))
          return
        }
        sent = true
        c.enqueue(limit === undefined ? bytes : bytes.slice(0, limit))
      },
    })
    const headers = new Headers({ 'content-length': String(bytes.length) })
    if (opts.etag) headers.set('etag', opts.etag)
    return new Response(body, { status: start > 0 ? 206 : 200, headers })
  })
  return { fetchFn, calls }
}

const read = async (res: Response) => new Uint8Array(await res.arrayBuffer())

describe('createResumableFetch (ADR-0072 pkt 7)', () => {
  it('po zerwaniu w połowie dociąga resztę przez Range i składa cały plik', async () => {
    const store = memoryStore()
    const server = fakeServer({ etag: '"v1"', breakAfter: 4 })
    const fetchFn = createResumableFetch(server.fetchFn, store)

    await expect(read(await fetchFn(URL_A))).rejects.toThrow()
    expect(store.data.has(URL_A)).toBe(true)

    const res = await fetchFn(URL_A)
    expect(server.calls.at(-1)).toBe('bytes=4-')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-length')).toBe('10')
    expect(await read(res)).toEqual(FILE)
    expect(store.data.has(URL_A)).toBe(false)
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
})
