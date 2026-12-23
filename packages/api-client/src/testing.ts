/**
 * Pomocnik testowy: podmiana `fetch` i zbieranie wywołań.
 * Używany wyłącznie w testach - nie jest częścią publicznego API pakietu.
 */
import { vi } from 'vitest'

export interface RecordedCall {
  url: string
  method: string
  body: unknown
  headers: Record<string, string>
  /** Tryb `fetch.cache` (ADR-0117: `no-store` omija cache service workera). */
  cache?: RequestCache
}

export const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

export const emptyResponse = (status = 204): Response => new Response(null, { status })

/** Podmienia globalny `fetch` na funkcję sterowaną przez test. */
export const installFetch = (
  handler: (call: RecordedCall, index: number) => Response | Promise<Response>,
): { calls: RecordedCall[] } => {
  const calls: RecordedCall[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const call: RecordedCall = {
        url: String(input),
        method: init?.method ?? 'GET',
        body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
        headers: (init?.headers ?? {}) as Record<string, string>,
        cache: init?.cache,
      }
      calls.push(call)
      return handler(call, calls.length - 1)
    }),
  )
  return { calls }
}

/** Odpowiedź błędu w formacie PocketBase. */
export const pbError = (status: number, data?: unknown): Response =>
  jsonResponse({ code: status, message: 'Failed to create record.', data }, status)

export const base64Url = (value: string): string =>
  Buffer.from(value, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

/** Token JWT w formacie `header.payload.signature` (podpis nie jest sprawdzany). */
export const fakeJwt = (payload: Record<string, unknown>): string =>
  `${base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${base64Url(JSON.stringify(payload))}.signature`
