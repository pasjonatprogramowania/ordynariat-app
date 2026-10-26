/**
 * Testy kontraktowe api-client z MSW (T-05, projekt `api-client`, happy-dom).
 *
 * Serwer jest podłączony W TYM PLIKU (`beforeAll`/`afterEach`/`afterAll`) -
 * globalny setup (`tests/setup/vitest.setup.ts`) czyści tylko stan
 * przeglądarki, nie dotyka MSW.
 *
 * Mocki MSW żyją w `tests/mocks/` - poza `rootDir` pakietu (`src`), więc
 * statyczny import łamałby `tsc --noEmit` (TS6059). Dlatego ładujemy je
 * dynamicznie przez zmienną (niewidoczna dla analizatora vite) - runner
 * rozwiązuje ścieżkę względem tego pliku w runtime.
 *
 * UWAGA: `fetch` z happy-dom robi prawdziwe żądania (preflight CORS + DNS)
 * i omija interceptory `msw/node`. Dlatego ten plik podmienia globalny
 * `fetch` na minimalną implementację opartą o `node:http(s)` (którą MSW
 * przechwytuje) - wyłącznie w obrębie tych testów.
 */
import * as http from 'node:http'
import * as https from 'node:https'
import { COLLECTIONS } from '@ordynariat/shared'
import { http as mswHttp, HttpResponse } from 'msw'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createPocketBaseClient } from '../client.js'
import { createRepositories } from '../repositories.js'
import fixture from '../../../../tests/mocks/fixtures/pilgrimage-api.json'

import {
  handlersTimeout,
  handlersUnauthorized,
  handlersValidationError,
  pbList,
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore: mocki w tests/mocks sa poza rootDir pakietu (TS6059)
} from '../../../../tests/mocks/handlers.js'
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore: mocki w tests/mocks sa poza rootDir pakietu (TS6059)
import { listenOptions, server } from '../../../../tests/mocks/server.js'

const BASE_URL = 'http://msw.test'

/** MSW woła oryginalny `fetch` z (`Request`, init) albo (url, init) - oba kształty. */
const toUrlString = (input: unknown): string => {
  if (typeof input === 'string') return input
  if (typeof input === 'object' && input !== null) {
    const shaped = input as { url?: unknown; href?: unknown }
    if (typeof shaped.url === 'string') return shaped.url
    if (typeof shaped.href === 'string') return shaped.href
  }
  return String(input)
}

/** Minimalny `fetch` na `node:http(s)` - pod MSW, z obsługą `AbortSignal`. */
const nodeFetch = (input: string | URL, init: RequestInit = {}): Promise<Response> =>
  new Promise((resolve, reject) => {
    const url = new URL(toUrlString(input))
    const transport = url.protocol === 'https:' ? https : http
    const headers: Record<string, string> = {}
    const raw = init.headers
    if (raw instanceof Headers) raw.forEach((value, key) => (headers[key] = value))
    else if (Array.isArray(raw)) for (const [key, value] of raw) headers[key] = value
    else if (raw !== undefined) Object.assign(headers, raw)

    const req = transport.request(url, { method: init.method ?? 'GET', headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        const responseHeaders: Record<string, string> = {}
        for (const [key, value] of Object.entries(res.headers)) {
          if (value !== undefined) responseHeaders[key] = Array.isArray(value) ? value.join(', ') : value
        }
        resolve(
          new Response(Buffer.concat(chunks), {
            status: res.statusCode ?? 200,
            headers: responseHeaders,
          }),
        )
      })
    })
    req.on('error', reject)
    const signal = init.signal
    if (signal) {
      const abortError = (): Error => Object.assign(new Error('Aborted'), { name: 'AbortError' })
      if (signal.aborted) {
        reject(abortError())
        return
      }
      // Odrzucamy od razu - MSW może przetrzymać żądanie (delay) i `destroy`
      // nie zawsze dobija emulowanej odpowiedzi. Pierwsze rozstrzygnięcie wygrywa.
      signal.addEventListener(
        'abort',
        () => {
          reject(abortError())
          try {
            req.destroy()
          } catch {
            /* emulowany request MSW - odrzucenie już poszło */
          }
        },
        { once: true },
      )
    }
    const body = init.body
    if (typeof body === 'string') req.write(body)
    else if (body instanceof Uint8Array) req.write(body)
    req.end()
  })

const globalScope = globalThis as unknown as Record<string, unknown>
let originalFetch: unknown

beforeAll(() => {
  originalFetch = globalScope['fetch']
  globalScope['fetch'] = nodeFetch as typeof fetch
  const windowScope = globalScope['window'] as Record<string, unknown> | undefined
  if (windowScope !== undefined) windowScope['fetch'] = nodeFetch as typeof fetch
  server.listen(listenOptions)
})

afterEach(() => {
  server.resetHandlers()
})

afterAll(() => {
  server.close()
  globalScope['fetch'] = originalFetch
  const windowScope = globalScope['window'] as Record<string, unknown> | undefined
  if (windowScope !== undefined) windowScope['fetch'] = originalFetch
})

describe('msw (T-05)', () => {
  it('contentRepo.songs zwraca dane z handlera', async () => {
    const repos = createRepositories(createPocketBaseClient({ baseUrl: BASE_URL }))
    const result = await repos.songs.list('p1')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.data).toHaveLength(fixture.songs.items.length)
      expect(result.data[0]?.slug).toBe(fixture.songs.items[0]?.slug)
      expect(result.data[0]?.title).toBe('Pieśń Przykładowa')
    }
  })

  it('nieobsłużony URL failuje test (onUnhandledRequest: error)', async () => {
    await expect(fetch(`${BASE_URL}/api/nie-ma-takiego-endpointu`)).rejects.toThrow(/MSW|Unhandled|unmocked/i)
  })

  it('handlersValidationError mapuje się na AppError kind validation z details', async () => {
    server.use(...handlersValidationError)
    const repos = createRepositories(createPocketBaseClient({ baseUrl: BASE_URL }))
    const result = await repos.participants.list('p1')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.kind).toBe('validation')
      expect(result.error.details?.map((detail) => detail.path)).toContain('email')
    }
  })

  it('401 mapuje się na kind unauthorized', async () => {
    server.use(...handlersUnauthorized)
    const repos = createRepositories(createPocketBaseClient({ baseUrl: BASE_URL }))
    const result = await repos.participants.list('p1')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.kind).toBe('unauthorized')
  })

  it('handlersTimeout opóźnia odpowiedź o ponad 3 s (limit klienta F-04)', { timeout: 15000 }, async () => {
    server.use(...handlersTimeout)
    const slow = createPocketBaseClient({ baseUrl: BASE_URL, timeoutMs: 8000, retries: 0 })
    const start = Date.now()
    const result = await slow.list(COLLECTIONS.songs)
    expect(Date.now() - start).toBeGreaterThan(3000)
    expect(result.page).toBe(1)
  })

  it('izolacja server.use nie wycieka do kolejnego testu (1/2)', async () => {
    server.use(
      mswHttp.get(`*/api/collections/${COLLECTIONS.songs}/records`, () => HttpResponse.json(pbList([]))),
    )
    const repos = createRepositories(createPocketBaseClient({ baseUrl: BASE_URL }))
    const result = await repos.songs.list('p1-izolacja-1')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.data).toHaveLength(0)
  })

  it('izolacja server.use nie wycieka do kolejnego testu (2/2)', async () => {
    const repos = createRepositories(createPocketBaseClient({ baseUrl: BASE_URL }))
    const result = await repos.songs.list('p1-izolacja-2')
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.data).toHaveLength(fixture.songs.items.length)
  })
})
