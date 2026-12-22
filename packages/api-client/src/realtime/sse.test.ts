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

  /** Strumień zostaje otwarty po PB_CONNECT - reconnect może pochodzić tylko z odpowiedzi POST. */
  const stubRealtime = (postStatus: () => number) => {
    const calls = { gets: 0, posts: 0 }
    const encoder = new TextEncoder()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        if (init?.method === 'POST') {
          calls.posts++
          return new Response('{}', { status: postStatus() })
        }
        calls.gets++
        const frame = `event: PB_CONNECT\ndata: {"clientId":"c${calls.gets}"}\n\n`
        return new Response(
          new ReadableStream<Uint8Array>({
            start: (controller) => controller.enqueue(encoder.encode(frame)),
          }),
          { status: 200 },
        )
      }),
    )
    return calls
  }

  it('403 na subskrypcję (wyłączony czat) kończy połączenie i nie ponawia', async () => {
    const calls = stubRealtime(() => 403)
    const onUnauthorized = vi.fn()
    const onStatusChange = vi.fn()
    const client = new RealtimeClient({
      baseUrl: 'http://pb.test',
      getToken: () => '',
      onUnauthorized,
      onStatusChange,
    })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(120_000)
      expect(calls).toEqual({ gets: 1, posts: 1 })
      expect(onUnauthorized).toHaveBeenCalledWith(403)
      expect(onStatusChange).toHaveBeenLastCalledWith(false)
    } finally {
      client.stop()
    }
  })

  it('inny błąd subskrypcji ponawia z rosnącym odstępem aż do sukcesu', async () => {
    let status = 500
    const calls = stubRealtime(() => status)
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    try {
      client.subscribe('chat_messages', () => {})
      // Próby w 0, 1, 3 i 7 s; stały odstęp 1 s dałby osiem.
      await vi.advanceTimersByTimeAsync(7_500)
      expect(calls.gets).toBe(4)
      status = 204
      await vi.advanceTimersByTimeAsync(60_000)
      expect(calls.gets).toBe(5)
    } finally {
      client.stop()
    }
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

  it('nie planuje kolejnego reconnectu dla przerwanego połączenia po ponownym starcie', async () => {
    vi.useFakeTimers()
    let calls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        calls++
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'))
          })
        })
      }),
    )

    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    client.subscribe('chat_messages', () => {})
    client.subscribe('chat_messages', () => {}) // lub ponowne connect przez unsub/sub
    client.stop()
    const unsub1 = client.subscribe('room_a', () => {})
    unsub1()
    client.subscribe('room_b', () => {})
    await Promise.resolve()
    await Promise.resolve()

    const callsBeforeTimer = calls
    await vi.advanceTimersByTimeAsync(1500)
    expect(calls).toBe(callsBeforeTimer)
    client.stop()
    vi.useRealTimers()
  })

  it('nie wywołuje fetch gdy navigator.onLine === false i wznawia po zdarzeniu online', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const fetchMock = vi.fn(async () => streamResponse([]))
    vi.stubGlobal('fetch', fetchMock)

    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    client.subscribe('chat_messages', () => {})
    await Promise.resolve()

    expect(fetchMock).toHaveBeenCalledTimes(0)

    vi.stubGlobal('navigator', { onLine: true })
    window.dispatchEvent(new Event('online'))
    await Promise.resolve()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    client.stop()
  })
})
