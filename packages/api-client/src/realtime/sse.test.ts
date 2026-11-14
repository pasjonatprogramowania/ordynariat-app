import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RealtimeClient } from './sse.js'

const encoder = new TextEncoder()

const streamResponse = (chunks: string[]) => {
  let i = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(encoder.encode(chunks[i++]))
      else controller.close()
    },
  })
  return new Response(body, { status: 200 })
}

describe('RealtimeClient', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('łączy się i wysyła subskrypcje po PB_CONNECT', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const connectFrame = 'event: PB_CONNECT\ndata: {"clientId":"c1"}\n\n'
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      if (!init?.method || init.method === 'GET') return streamResponse([connectFrame])
      return new Response('{}', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => 'tok' })
    client.subscribe('chat_messages', () => {})
    await vi.runAllTicks()
    await Promise.resolve()
    await Promise.resolve()

    expect(calls.some((c) => c.url.endsWith('/api/realtime') && c.init?.method === 'POST')).toBe(true)
    client.stop()
  })

  it('dostarcza zdarzenie rekordu do pasującego handlera bez duplikatów', async () => {
    const events: unknown[] = []
    const connectFrame = 'event: PB_CONNECT\ndata: {"clientId":"c1"}\n\n'
    const msgFrame = 'event: chat_messages\ndata: {"action":"create","record":{"id":"m1","room":"r1"}}\n\n'
    let phase = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        if (init?.method === 'POST') return new Response('{}', { status: 200 })
        phase++
        if (phase === 1) return streamResponse([connectFrame, msgFrame])
        return streamResponse([])
      }),
    )

    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    client.subscribe('chat_messages', (e) => events.push(e))
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    client.stop()

    expect(events.length).toBe(1)
  })

  it('obsługuje wielu handlerów tego samego tematu', async () => {
    const a: unknown[] = []
    const b: unknown[] = []
    const connectFrame = 'event: PB_CONNECT\ndata: {"clientId":"c1"}\n\n'
    const msgFrame = 'event: chat_messages\ndata: {"action":"create","record":{"id":"m1","room":"r1"}}\n\n'
    let phase = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        if (init?.method === 'POST') return new Response('{}', { status: 200 })
        phase++
        if (phase === 1) return streamResponse([connectFrame, msgFrame])
        return streamResponse([])
      }),
    )

    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    client.subscribe('chat_messages', (e) => a.push(e))
    client.subscribe('chat_messages', (e) => b.push(e))
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(a.length).toBe(1)
    expect(b.length).toBe(1)
    client.stop()
  })
})
