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

  /**
   * Strumień GET: ramka PB_CONNECT; po abortcie zrywa się jak prawdziwy fetch (AbortError).
   * `closeAfterConnect` symuluje zamknięcie strumienia przez serwer.
   */
  const connectStream = (clientId: string, signal?: AbortSignal | null, closeAfterConnect = false) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`event: PB_CONNECT\ndata: {"clientId":"${clientId}"}\n\n`))
          if (closeAfterConnect) controller.close()
          signal?.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')))
        },
      }),
      { status: 200 },
    )

  const okReply = () => new Response(null, { status: 200 })

  interface Deferred<T> {
    promise: Promise<T>
    resolve: (value: T) => void
    reject: (reason: unknown) => void
  }

  /** Odpowiedź, którą test dostarcza ręcznie: spóźniony POST albo GET. */
  const deferred = <T>(): Deferred<T> => {
    let resolve!: (value: T) => void
    let reject!: (reason: unknown) => void
    const promise = new Promise<T>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  /**
   * Fałszywy serwer PB: każde GET dostaje kolejne clientId (c1, c2, ...), POST trafia do `onPost`.
   * `signals` to sygnały kolejnych GET, `posts` to ciała wysłanych subskrypcji.
   */
  const stubServer = (
    onPost: (init: RequestInit) => Response | Promise<Response>,
    onGet: (n: number, signal?: AbortSignal | null) => Response | Promise<Response> = (n, signal) =>
      connectStream(`c${n}`, signal),
  ) => {
    const signals: (AbortSignal | null | undefined)[] = []
    const posts: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        if (init?.method === 'POST') {
          posts.push(String(init.body))
          return onPost(init)
        }
        signals.push(init?.signal)
        return onGet(signals.length, init?.signal)
      }),
    )
    return { signals, posts }
  }

  it('błąd sieci subskrypcji zrywa strumień, zgłasza rozłączenie i ponawia z rosnącym odstępem', async () => {
    const onStatusChange = vi.fn()
    const server = stubServer(() => {
      throw new TypeError('Failed to fetch')
    })
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onStatusChange })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0)
      expect(server.signals.length).toBe(1)
      expect(server.signals[0]?.aborted).toBe(true)
      expect(onStatusChange).toHaveBeenLastCalledWith(false)
      // Odstępy 1, 2, 4, 8, 16 s, potem limit 30 s. Otwarcie strumienia (PB_CONNECT) nie zeruje odstępu.
      const delays = [1000, 2000, 4000, 8000, 16000, 30000, 30000]
      for (const [i, delay] of delays.entries()) {
        await vi.advanceTimersByTimeAsync(delay - 1)
        expect(server.signals.length).toBe(i + 1)
        await vi.advanceTimersByTimeAsync(1)
        expect(server.signals.length).toBe(i + 2)
        expect(server.signals[i]?.aborted).toBe(true)
      }
    } finally {
      client.stop()
    }
  })

  it('po udanej subskrypcji odstęp znów wynosi 1 s', async () => {
    const failures = [true, true, false, true] // POST 1, 2 i 4 kończą się błędem sieci, POST 3 się udaje
    const server = stubServer(() => {
      if (failures.shift()) throw new TypeError('Failed to fetch')
      return okReply()
    })
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0) // POST 1: błąd, kolejna próba za 1 s
      await vi.advanceTimersByTimeAsync(1000) // POST 2: błąd, kolejna za 2 s
      await vi.advanceTimersByTimeAsync(1999)
      expect(server.signals.length).toBe(2)
      await vi.advanceTimersByTimeAsync(1) // POST 3: sukces
      expect(server.signals.length).toBe(3)
      client.subscribe('room_b', () => {}) // POST 4: błąd, a odstęp znów 1 s, nie 4 s
      await vi.advanceTimersByTimeAsync(999)
      expect(server.signals.length).toBe(3)
      await vi.advanceTimersByTimeAsync(1)
      expect(server.signals.length).toBe(4)
    } finally {
      client.stop()
    }
  })

  /** Połączenie 1 wisi na POST, połączenie 2 je zastępuje, potem przychodzi spóźniona odpowiedź POST 1. */
  const expectLateOldPostIgnored = async (settleOldPost: (post: Deferred<Response>) => void) => {
    const onStatusChange = vi.fn()
    const oldPost = deferred<Response>()
    let postCount = 0
    const server = stubServer(() => {
      postCount += 1
      return postCount === 1 ? oldPost.promise : okReply()
    })
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onStatusChange })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0) // połączenie 1: POST wisi bez odpowiedzi
      window.dispatchEvent(new Event('online')) // połączenie 2 zastępuje pierwsze
      await vi.advanceTimersByTimeAsync(0) // połączenie 2: PB_CONNECT, POST się udaje
      expect(server.signals.length).toBe(2)
      settleOldPost(oldPost)
      await vi.advanceTimersByTimeAsync(0)
      expect(server.signals[1]?.aborted).toBe(false)
      expect(onStatusChange).toHaveBeenLastCalledWith(true)
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(server.signals.length).toBe(2)
    } finally {
      client.stop()
    }
  }

  it('spóźniony błąd POST starego połączenia nie rusza nowego połączenia', () =>
    expectLateOldPostIgnored((post) => post.reject(new TypeError('Failed to fetch'))))

  it('spóźniona odpowiedź 500 na stary POST nie rusza nowego połączenia', () =>
    expectLateOldPostIgnored((post) => post.resolve(new Response(null, { status: 500 }))))

  it('spóźniony błąd POST w trakcie ponownego łączenia nie przerywa nowego strumienia', async () => {
    const onStatusChange = vi.fn()
    const oldPost = deferred<Response>()
    const newGet = deferred<Response>()
    let postCount = 0
    const server = stubServer(
      () => {
        postCount += 1
        return postCount === 1 ? oldPost.promise : okReply()
      },
      (n, signal) => (n === 1 ? connectStream('c1', signal) : newGet.promise),
    )
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onStatusChange })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0) // połączenie 1: POST wisi
      window.dispatchEvent(new Event('online')) // połączenie 2 przerywa 1, ale jego GET nie dostał PB_CONNECT
      await vi.advanceTimersByTimeAsync(0)
      oldPost.reject(new TypeError('Failed to fetch')) // spóźniony błąd starego POST
      await vi.advanceTimersByTimeAsync(0)
      expect(server.signals[0]?.aborted).toBe(true)
      expect(server.signals[1]?.aborted).toBe(false)
      expect(onStatusChange).toHaveBeenLastCalledWith(true)
      // Jedyny timer to limit nagłówków GET połączenia 2; po spóźnionym POST starego nic więcej nie zostaje.
      expect(vi.getTimerCount()).toBe(1)
      newGet.resolve(connectStream('c2', server.signals[1]))
      await vi.advanceTimersByTimeAsync(0)
      expect(server.posts.at(-1)).toContain('"clientId":"c2"')
      expect(server.signals[1]?.aborted).toBe(false)
    } finally {
      client.stop()
    }
  })

  it('w trakcie ponownego łączenia subskrypcja nie idzie ze starym clientId', async () => {
    const server = stubServer(() => okReply())
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0)
      window.dispatchEvent(new Event('online')) // ponowne połączenie: PB_CONNECT jeszcze nie przyszedł
      client.subscribe('room_b', () => {})
      await vi.advanceTimersByTimeAsync(0)
      expect(server.posts.filter((body) => body.includes('"clientId":"c1"'))).toHaveLength(1)
      expect(server.posts.at(-1)).toContain('"clientId":"c2"')
      expect(server.posts.at(-1)).toContain('room_b')
    } finally {
      client.stop()
    }
  })

  it('w oczekiwaniu na ponowne połączenie POST nie idzie ze zerwanym clientId i nie przesuwa reconnectu', async () => {
    let offline = false
    const server = stubServer(
      () => {
        if (offline) throw new TypeError('Failed to fetch')
        return okReply()
      },
      (n, signal) => connectStream(`c${n}`, signal, n === 1),
    )
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(500) // serwer zamknął strumień c1: reconnect za 1 s
      offline = true
      client.subscribe('room_b', () => {}) // w oczekiwaniu: POST na zamknięte c1 nie może przesunąć reconnectu
      offline = false
      await vi.advanceTimersByTimeAsync(499)
      expect(server.signals.length).toBe(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(server.signals.length).toBe(2)
      expect(server.posts.filter((body) => body.includes('"clientId":"c1"'))).toHaveLength(1)
      expect(server.posts.at(-1)).toContain('room_b')
    } finally {
      client.stop()
    }
  })

  /** Zatrzymanie w trakcie POST, potem spóźniona odpowiedź: nic nie może zaplanować reconnectu. */
  const expectNothingPlannedAfterStop = async (settleLatePost: (post: Deferred<Response>) => void) => {
    const onStatusChange = vi.fn()
    const post = deferred<Response>()
    const server = stubServer(() => post.promise)
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onStatusChange })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0)
      client.stop()
      const callsAfterStop = onStatusChange.mock.calls.length
      settleLatePost(post)
      await vi.advanceTimersByTimeAsync(0)
      expect(onStatusChange.mock.calls.length).toBe(callsAfterStop)
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(120_000)
      expect(server.signals.length).toBe(1)
    } finally {
      client.stop()
    }
  }

  it('po stop() spóźniony błąd sieci POST nie planuje reconnectu', () =>
    expectNothingPlannedAfterStop((post) => post.reject(new TypeError('Failed to fetch'))))

  it('po stop() spóźniona odpowiedź 500 na POST nie planuje reconnectu', () =>
    expectNothingPlannedAfterStop((post) => post.resolve(new Response(null, { status: 500 }))))

  it('AbortError z naszego przerwania połączenia nic nie planuje', async () => {
    const onStatusChange = vi.fn()
    const postSignals: (AbortSignal | null | undefined)[] = []
    const server = stubServer((init) => {
      postSignals.push(init.signal)
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })
    })
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onStatusChange })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0) // POST wisi, z sygnałem połączenia
      window.dispatchEvent(new Event('online')) // nowe połączenie przerywa POST starego: AbortError
      await vi.advanceTimersByTimeAsync(0)
      expect(postSignals.map((signal) => signal?.aborted)).toEqual([true, false])
      expect(server.signals.length).toBe(2)
      expect(onStatusChange).not.toHaveBeenCalledWith(false)
      // Jedyny timer to limit POST połączenia 2 (wisi); POST starego połączenia nie zostawił timera.
      expect(vi.getTimerCount()).toBe(1)
    } finally {
      client.stop()
    }
  })

  it('strumień zamknięty przez serwer: spóźniony błąd POST nie odsuwa ponownego połączenia', async () => {
    const oldPost = deferred<Response>()
    const server = stubServer(
      () => (server.posts.length === 1 ? oldPost.promise : okReply()),
      (n, signal) => connectStream(`c${n}`, signal, n === 1),
    )
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(600) // serwer zamknął strumień, połączenie zaplanowane na 1 s
      oldPost.reject(new TypeError('Failed to fetch'))
      await vi.advanceTimersByTimeAsync(400)
      expect(server.signals.length).toBe(2)
    } finally {
      client.stop()
    }
  })

  it('przy navigator.onLine === false nieudany POST nie wywołuje fetch do zdarzenia online', async () => {
    const onStatusChange = vi.fn()
    let offline = false
    const server = stubServer(() => {
      if (offline) throw new TypeError('Failed to fetch')
      return okReply()
    })
    vi.stubGlobal('navigator', { onLine: true })
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onStatusChange })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0)
      expect(server.signals.length).toBe(1)

      offline = true
      vi.stubGlobal('navigator', { onLine: false })
      client.subscribe('room_b', () => {}) // POST kończy się błędem sieci
      await vi.advanceTimersByTimeAsync(120_000)
      expect(server.signals.length).toBe(1) // offline: żadnego GET, status to rozłączenie
      expect(onStatusChange).toHaveBeenLastCalledWith(false)

      offline = false
      vi.stubGlobal('navigator', { onLine: true })
      window.dispatchEvent(new Event('online'))
      await vi.advanceTimersByTimeAsync(0)
      expect(server.signals.length).toBe(2)
    } finally {
      client.stop()
    }
  })

  /** Limit czasu żądań realtime (#715): POST subskrypcji i oczekiwanie na nagłówki GET. */
  const LIMIT_MS = 10_000

  /** Żądanie bez odpowiedzi, dopóki nie zostanie przerwane (jak prawdziwy fetch). */
  const hangUntilAborted = (signal?: AbortSignal | null) =>
    new Promise<Response>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    })

  it('GET bez nagłówków przez 10 s zrywa się jak błąd sieci i ponawia z rosnącym odstępem', async () => {
    const onStatusChange = vi.fn()
    const server = stubServer(
      () => okReply(),
      (n, signal) => (n <= 2 ? hangUntilAborted(signal) : connectStream(`c${n}`, signal)),
    )
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onStatusChange })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(LIMIT_MS - 1)
      expect(server.signals[0]?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(server.signals[0]?.aborted).toBe(true)
      expect(onStatusChange).toHaveBeenLastCalledWith(false)
      // Ponowienie po 1 s; drugi GET też wisi, więc kolejne ponowienie po 2 s.
      await vi.advanceTimersByTimeAsync(999)
      expect(server.signals.length).toBe(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(server.signals.length).toBe(2)
      await vi.advanceTimersByTimeAsync(LIMIT_MS)
      expect(server.signals[1]?.aborted).toBe(true)
      await vi.advanceTimersByTimeAsync(1_999)
      expect(server.signals.length).toBe(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(server.signals.length).toBe(3)
    } finally {
      client.stop()
    }
  })

  it('POST subskrypcji bez odpowiedzi przez 10 s działa jak błąd sieci: zrywa strumień i ponawia', async () => {
    const onStatusChange = vi.fn()
    const server = stubServer((init) => hangUntilAborted(init.signal))
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onStatusChange })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(LIMIT_MS - 1)
      expect(server.signals[0]?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(server.signals[0]?.aborted).toBe(true)
      expect(onStatusChange).toHaveBeenLastCalledWith(false)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(server.signals.length).toBe(2)
    } finally {
      client.stop()
    }
  })

  it('otwarty strumień po udanej subskrypcji nie ma limitu czasu', async () => {
    const server = stubServer(() => okReply())
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(server.signals.length).toBe(1)
      expect(server.signals[0]?.aborted).toBe(false)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      client.stop()
    }
  })

  it('nagłówki GET przed limitem zdejmują timer: strumień nie zostaje przerwany po 10 s', async () => {
    const server = stubServer(
      () => okReply(),
      (n, signal) =>
        new Promise<Response>((resolve) => setTimeout(() => resolve(connectStream(`c${n}`, signal)), 9_000)),
    )
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(9_000)
      await vi.advanceTimersByTimeAsync(LIMIT_MS * 3)
      expect(server.signals.length).toBe(1)
      expect(server.signals[0]?.aborted).toBe(false)
    } finally {
      client.stop()
    }
  })

  it('stop() zdejmuje timer żądania, które jeszcze czeka na odpowiedź', async () => {
    const server = stubServer((init) => hangUntilAborted(init.signal))
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    client.subscribe('chat_messages', () => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(1)
    client.stop()
    expect(vi.getTimerCount()).toBe(0)
    expect(server.signals[0]?.aborted).toBe(true)
  })

  it('udana odpowiedź POST zdejmuje timer żądania', async () => {
    const post = deferred<Response>()
    const server = stubServer(() => post.promise)
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '' })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.getTimerCount()).toBe(1)
      post.resolve(okReply())
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(server.signals[0]?.aborted).toBe(false)
    } finally {
      client.stop()
    }
  })

  it('onReconnected nie działa przy pierwszym połączeniu, nawet gdy subskrypcja się uda', async () => {
    const onReconnected = vi.fn()
    const server = stubServer(() => okReply())
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onReconnected })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0)
      client.subscribe('room_b', () => {})
      await vi.advanceTimersByTimeAsync(0)
      expect(server.posts.length).toBe(2)
      expect(onReconnected).not.toHaveBeenCalled()
    } finally {
      client.stop()
    }
  })

  it('onFirstSubscribed działa raz, po udanej subskrypcji pierwszego połączenia', async () => {
    const onFirstSubscribed = vi.fn()
    stubServer(() => okReply())
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onFirstSubscribed })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0)
      client.subscribe('room_b', () => {})
      await vi.advanceTimersByTimeAsync(0)
      expect(onFirstSubscribed).toHaveBeenCalledTimes(1)
    } finally {
      client.stop()
    }
  })

  it('start offline, potem online: pierwsze udane połączenie z subskrypcją woła onReconnected', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const onReconnected = vi.fn()
    const server = stubServer(() => okReply())
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onReconnected })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0)
      expect(server.posts.length).toBe(0)

      vi.stubGlobal('navigator', { onLine: true })
      window.dispatchEvent(new Event('online'))
      await vi.advanceTimersByTimeAsync(0)
      expect(server.posts.length).toBe(1)
      expect(onReconnected).toHaveBeenCalledTimes(1)
    } finally {
      client.stop()
    }
  })

  it('po ponownym połączeniu z udaną subskrypcją onReconnected działa raz, po POST', async () => {
    const onReconnected = vi.fn()
    const server = stubServer(
      () => okReply(),
      (n, signal) => connectStream(`c${n}`, signal, n === 1),
    )
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onReconnected })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(500) // serwer zamknął c1: ponowne połączenie za 1 s
      expect(onReconnected).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(500) // c2: PB_CONNECT i udany POST
      expect(server.posts.length).toBe(2)
      expect(onReconnected).toHaveBeenCalledTimes(1)
      client.subscribe('room_b', () => {}) // kolejna subskrypcja na tym samym połączeniu
      await vi.advanceTimersByTimeAsync(0)
      expect(onReconnected).toHaveBeenCalledTimes(1)
    } finally {
      client.stop()
    }
  })

  it('nieudany POST ponownego połączenia nie woła onReconnected; dopiero udany POST', async () => {
    const onReconnected = vi.fn()
    const replies = [okReply(), new Response(null, { status: 500 }), okReply()]
    const server = stubServer(
      () => replies.shift() ?? okReply(),
      (n, signal) => connectStream(`c${n}`, signal, n === 1),
    )
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onReconnected })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(1_000) // c2: POST dostaje 500
      expect(server.posts.length).toBe(2)
      expect(onReconnected).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2_000) // c3: udany POST
      expect(server.posts.length).toBe(3)
      expect(onReconnected).toHaveBeenCalledTimes(1)
    } finally {
      client.stop()
    }
  })

  it('spóźniona odpowiedź POST starego połączenia nie woła onReconnected', async () => {
    const onReconnected = vi.fn()
    const oldPost = deferred<Response>()
    const newPost = deferred<Response>()
    let postCount = 0
    stubServer(() => {
      postCount += 1
      return postCount === 1 ? oldPost.promise : newPost.promise
    })
    const client = new RealtimeClient({ baseUrl: 'http://pb.test', getToken: () => '', onReconnected })
    try {
      client.subscribe('chat_messages', () => {})
      await vi.advanceTimersByTimeAsync(0) // połączenie 1: POST wisi
      window.dispatchEvent(new Event('online')) // połączenie 2 zastępuje pierwsze, jego POST też wisi
      await vi.advanceTimersByTimeAsync(0)
      oldPost.resolve(okReply()) // spóźniona odpowiedź połączenia 1
      await vi.advanceTimersByTimeAsync(0)
      expect(onReconnected).not.toHaveBeenCalled()
      newPost.resolve(okReply())
      await vi.advanceTimersByTimeAsync(0)
      expect(onReconnected).toHaveBeenCalledTimes(1)
    } finally {
      client.stop()
    }
  })
})
