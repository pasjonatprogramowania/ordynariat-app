import { describe, expect, it, vi } from 'vitest'
import { createModelFetch } from './modelSource'

const HF = 'https://huggingface.co/Xenova/m2m100_418M/resolve/main/config.json'
const MIRROR = 'https://app.example.org/models'
const PROBE_MIRROR = `${MIRROR}/onnx-community/Qwen3-0.6B-ONNX/onnx/model_q4f16.onnx`

/** Atrapa sieci: odpowiedź i opóźnienie zależne od adresu. */
const fakeNetwork = (
  routes: Record<string, { status: number; delayMs?: number; contentType?: string } | 'error'>,
) => {
  const calls: string[] = []
  const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push(url)
    const prefix = Object.keys(routes).find((key) => url.startsWith(key))
    const route = (prefix && routes[prefix]) || { status: 404 }
    if (route === 'error') throw new TypeError('Failed to fetch')
    await new Promise((resolve) => setTimeout(resolve, route.delayMs ?? 0))
    return new Response('x', {
      status: route.status,
      headers: route.contentType ? { 'content-type': route.contentType } : undefined,
    })
  })
  return { fetchFn, calls }
}

describe('pobieranie modeli z lustra albo Hugging Face (ADR-0082)', () => {
  it('szybsze lustro: pliki modeli idą z lustra, pomiar tylko raz', async () => {
    const net = fakeNetwork({
      [MIRROR]: { status: 206 },
      'https://huggingface.co/': { status: 206, delayMs: 60 },
    })
    const modelFetch = createModelFetch({ fetch: net.fetchFn, mirrorBase: MIRROR, timeZone: 'Europe/Warsaw' })
    await modelFetch(HF)
    await modelFetch(HF)
    expect(net.calls.filter((u) => u === PROBE_MIRROR)).toHaveLength(1)
    expect(net.calls.filter((u) => u === `${MIRROR}/Xenova/m2m100_418M/config.json`)).toHaveLength(2)
    expect(net.calls.filter((u) => u === HF)).toHaveLength(0)
  })

  it('brak pliku w lustrze (404) albo błąd sieci → ten sam plik z Hugging Face', async () => {
    const net = fakeNetwork({
      [`${MIRROR}/onnx-community`]: { status: 206 },
      [`${MIRROR}/Xenova`]: { status: 404 },
      'https://huggingface.co/': { status: 200, delayMs: 60 },
    })
    const modelFetch = createModelFetch({ fetch: net.fetchFn, mirrorBase: MIRROR, timeZone: 'Europe/Warsaw' })
    const res = await modelFetch(HF)
    expect(res.status).toBe(200)
    expect(net.calls.at(-1)).toBe(HF)
  })

  it('niedziałające lustro: wszystko z Hugging Face, bez prób lustra przy kolejnych plikach', async () => {
    const net = fakeNetwork({ [MIRROR]: 'error', 'https://huggingface.co/': { status: 200 } })
    const modelFetch = createModelFetch({ fetch: net.fetchFn, mirrorBase: MIRROR, timeZone: 'Europe/Warsaw' })
    await modelFetch(HF)
    await modelFetch(HF)
    expect(net.calls.filter((u) => u.startsWith(MIRROR))).toEqual([PROBE_MIRROR])
  })

  it('adresy spoza Hugging Face (runtime, OCR, API) idą bez zmian i bez pomiaru', async () => {
    const net = fakeNetwork({ 'https://app.example.org/assets': { status: 200 } })
    const modelFetch = createModelFetch({ fetch: net.fetchFn, mirrorBase: MIRROR, timeZone: 'Europe/Warsaw' })
    await modelFetch('https://app.example.org/assets/ort.wasm')
    expect(net.calls).toEqual(['https://app.example.org/assets/ort.wasm'])
  })

  it('lustro zwracające HTML (np. fallback SPA) jest odrzucane na rzecz Hugging Face', async () => {
    const net = fakeNetwork({
      [MIRROR]: { status: 200, contentType: 'text/html; charset=utf-8' },
      'https://huggingface.co/': { status: 200 },
    })
    const modelFetch = createModelFetch({ fetch: net.fetchFn, mirrorBase: MIRROR, timeZone: 'Europe/Warsaw' })
    const res = await modelFetch(HF)
    expect(res.status).toBe(200)
    expect(net.calls.at(-1)).toBe(HF)
  })

  it('przerwanie sygnałem caller signal przerywa zawieszony pomiar natychmiast i pozwala ponowić próbę', async () => {
    let hangHf = true
    const calls: string[] = []
    const fetchFn = vi.fn(
      (input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
          calls.push(url)
          if (url.startsWith(MIRROR)) {
            resolve(new Response('not found', { status: 404 }))
            return
          }
          if (!hangHf) {
            resolve(new Response('ok', { status: 200 }))
            return
          }
          const onAbort = () => reject(init?.signal?.reason ?? new DOMException('Aborted', 'AbortError'))
          if (init?.signal?.aborted) {
            onAbort()
            return
          }
          init?.signal?.addEventListener('abort', onAbort, { once: true })
        }),
    )

    const modelFetch = createModelFetch({ fetch: fetchFn, mirrorBase: MIRROR, timeZone: 'Europe/Warsaw' })
    const controller = new AbortController()
    const pending = modelFetch(HF, { signal: controller.signal })
    await vi.waitFor(() => expect(calls.some((u) => u.startsWith('https://huggingface.co/'))).toBe(true))
    controller.abort(new DOMException('Paused', 'AbortError'))
    await expect(pending).rejects.toThrow()

    // Kolejne wywołanie po wznowieniu wykonuje nowy pomiar i kończy się sukcesem.
    hangHf = false
    const resumed = await modelFetch(HF)
    expect(resumed.status).toBe(200)
    expect(calls.at(-1)).toBe(HF)
  })
})
