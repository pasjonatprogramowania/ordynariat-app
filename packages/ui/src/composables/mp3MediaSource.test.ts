/** Strumień MP3 przez MediaSource dla Chromium od 161 (#1000, ADR-0159). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { needsMediaSource, openMp3Stream } from './mp3MediaSource'
import { createLiveMassPlayer, STALLED_GRACE_MS } from './useLiveMassPlayer'

const CHROME = (version: number) =>
  `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Mobile Safari/537.36`

class FakeBuffer extends EventTarget {
  chunks: Uint8Array[] = []
  removed: [number, number][] = []
  buffered = { length: 0, start: () => 0, end: () => 0 }
  appendBuffer(chunk: Uint8Array): void {
    this.chunks.push(chunk)
    queueMicrotask(() => this.dispatchEvent(new Event('updateend')))
  }
  remove(from: number, to: number): void {
    this.removed.push([from, to])
    queueMicrotask(() => this.dispatchEvent(new Event('updateend')))
  }
}

class FakeMediaSource extends EventTarget {
  static last: FakeMediaSource
  static isTypeSupported = (type: string) => type === 'audio/mpeg'
  readyState = 'open'
  buffer = new FakeBuffer()
  ended: (string | undefined)[] = []
  constructor() {
    super()
    FakeMediaSource.last = this
  }
  addSourceBuffer(): FakeBuffer {
    return this.buffer
  }
  endOfStream(reason?: string): void {
    this.readyState = 'ended'
    this.ended.push(reason)
  }
}

let feed: ReadableStreamDefaultController<Uint8Array>
const fetchStream = vi.fn()
const flush = () => vi.advanceTimersByTimeAsync(0)
const element = (currentTime = 0) => ({ currentTime }) as HTMLAudioElement

const open = async (el = element()) => {
  const stream = openMp3Stream(el, 'https://app.example.org/live/msza.mp3?ticket=t')
  FakeMediaSource.last.dispatchEvent(new Event('sourceopen'))
  await flush()
  return { ...stream, source: FakeMediaSource.last }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('MediaSource', FakeMediaSource)
  vi.stubGlobal('fetch', fetchStream)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:msza')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  fetchStream
    .mockReset()
    .mockImplementation(
      async () =>
        new Response(new ReadableStream<Uint8Array>({ start: (controller) => void (feed = controller) })),
    )
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('needsMediaSource', () => {
  it.each([
    [CHROME(160), false],
    [CHROME(161), true],
    [CHROME(200), true],
    [CHROME(161).replace('Chrome', 'HeadlessChrome'), true],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) CriOS/161.0.0.0 Mobile/15E148 Safari/604.1',
      false,
    ],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0', false],
  ])('%s: %s', (userAgent, expected) => {
    expect(needsMediaSource(userAgent)).toBe(expected)
  })

  it('bez MediaSource zostaje zwykły adres', () => {
    vi.stubGlobal('MediaSource', undefined)
    expect(needsMediaSource(CHROME(161))).toBe(false)
  })
})

describe('openMp3Stream', () => {
  it('dokłada kolejne porcje w kolejności', async () => {
    const { source } = await open()
    feed.enqueue(new Uint8Array([1]))
    feed.enqueue(new Uint8Array([2]))
    await flush()
    expect(source.buffer.chunks.map((chunk) => chunk[0])).toEqual([1, 2])
    expect(source.ended).toEqual([])
  })

  it('usuwa dźwięk zagrany dawniej niż 30 s temu', async () => {
    const { source } = await open(element(100))
    source.buffer.buffered = { length: 1, start: () => 0, end: () => 105 }
    feed.enqueue(new Uint8Array([1]))
    await flush()
    expect(source.buffer.removed).toEqual([[0, 70]])
  })

  it('zerwanie po danych kończy strumień, żeby dograć zapas', async () => {
    const { source } = await open()
    feed.enqueue(new Uint8Array([1]))
    await flush()
    feed.error(new TypeError('network error'))
    await flush()
    expect(source.ended).toEqual([undefined])
  })

  it('odmowa serwera to błąd odtwarzacza', async () => {
    fetchStream.mockResolvedValue(new Response('', { status: 403 }))
    const { source } = await open()
    expect(source.ended).toEqual(['network'])
    expect((fetchStream.mock.calls[0]![1] as { signal: AbortSignal }).signal.aborted).toBe(true)
  })

  it('zamknięcie przerywa pobieranie i niczego nie zgłasza', async () => {
    const { source, close } = await open()
    const { signal } = fetchStream.mock.calls[0]![1] as { signal: AbortSignal }
    close()
    feed.error(new DOMException('przerwane', 'AbortError'))
    await flush()
    expect(signal.aborted).toBe(true)
    expect(source.ended).toEqual([])
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:msza')
  })
})

describe('odtwarzacz w Chrome 161', () => {
  const audio = () => document.querySelector<HTMLAudioElement>('[data-testid="live-mass-audio"]')!
  let player: ReturnType<typeof createLiveMassPlayer>
  const getTicket = vi.fn()

  beforeEach(async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(CHROME(161))
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
    getTicket.mockReset().mockResolvedValue({
      ok: true,
      data: { ticket: 't', streamUrl: '/live/msza.mp3?ticket=t', expiresAt: '2026-12-30T10:05:00Z' },
    })
    player = createLiveMassPlayer(
      {
        getStatus: async () => ({ ok: true, data: { live: true, mode: 'machine' } }),
        getTicket,
        getBaseUrl: () => 'https://app.example.org',
      },
      () => 0.5,
    )
    player.listen()
    await flush()
    FakeMediaSource.last.dispatchEvent(new Event('sourceopen'))
    await flush()
    audio().dispatchEvent(new Event('playing'))
  })

  afterEach(() => player.dispose())

  it('pobiera strumień z biletem i podaje go elementowi audio', () => {
    expect(audio().src).toBe('blob:msza')
    expect(fetchStream.mock.calls[0]![0]).toBe('https://app.example.org/live/msza.mp3?ticket=t')
    expect(player.state.value).toBe('playing')
  })

  it.each(['pause', 'stop'] as const)('%s przerywa pobieranie', (action) => {
    const { signal } = fetchStream.mock.calls[0]![1] as { signal: AbortSignal }
    player[action]()
    expect(signal.aborted).toBe(true)
  })

  it('pauza systemu też przerywa pobieranie', () => {
    const { signal } = fetchStream.mock.calls[0]![1] as { signal: AbortSignal }
    audio().dispatchEvent(new Event('pause'))
    expect(player.state.value).toBe('paused')
    expect(signal.aborted).toBe(true)
  })

  it('wznowienie przez system po pauzie łączy od nowa', async () => {
    audio().dispatchEvent(new Event('pause'))
    audio().dispatchEvent(new Event('play'))
    await flush()
    expect(player.state.value).toBe('reconnecting')
    expect(getTicket).toHaveBeenCalledTimes(2)
  })

  it('wznowienie przez system bez sieci próbuje dalej', async () => {
    getTicket.mockResolvedValueOnce({ ok: false })
    audio().dispatchEvent(new Event('pause'))
    audio().dispatchEvent(new Event('play'))
    // Zapas zamkniętego strumienia jeszcze gra, zanim przyjdzie odpowiedź z biletem.
    audio().dispatchEvent(new Event('playing'))
    await flush()
    expect(player.state.value).toBe('reconnecting')
    await vi.advanceTimersByTimeAsync(3_000)
    expect(getTicket).toHaveBeenCalledTimes(3)
  })

  it('rozmowa w trakcie ponownego łączenia nie przerywa prób', async () => {
    getTicket.mockResolvedValueOnce({ ok: false })
    audio().dispatchEvent(new Event('waiting'))
    await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS)
    audio().dispatchEvent(new Event('pause'))
    await vi.advanceTimersByTimeAsync(3_000)
    expect(getTicket).toHaveBeenCalledTimes(2)
    expect(player.state.value).toBe('reconnecting')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(getTicket).toHaveBeenCalledTimes(3)
  })

  it('cisza bez błędu łączy od nowa z nowym biletem', async () => {
    audio().dispatchEvent(new Event('waiting'))
    await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS)
    expect(player.state.value).toBe('reconnecting')
    await vi.advanceTimersByTimeAsync(3_000)
    expect(getTicket).toHaveBeenCalledTimes(2)
  })
})
