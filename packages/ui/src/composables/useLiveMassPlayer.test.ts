/**
 * Przerwa nadajnika (#958, ADR-0151): odtwarzacz wraca sam, a koniec transmisji
 * kończy próby. Zegar i generator losowy są sztuczne, nadajnik udaje `play()`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createLiveMassPlayer,
  STALLED_GRACE_MS,
  type LiveMassResult,
  type LiveMassStatus,
} from './useLiveMassPlayer'

const TUNNEL = 'https://tunel.example.org/s/tok/stream.mp3'
const LIMIT_MS = 180_000

let player: ReturnType<typeof createLiveMassPlayer> | null = null
let onAir = true
let blocked = false
/** Chwile prób połączenia ze strumieniem (bez cichego odblokowania dźwięku). */
let tries: number[] = []
/** `readyState` elementu: 4 = gra, 0 = nowe źródło bez danych. */
let ready = 4
const getStatus = vi.fn<() => Promise<LiveMassResult<LiveMassStatus>>>()
const getTicket = vi.fn()

const audio = (): HTMLAudioElement =>
  document.querySelector('[data-testid="live-mass-audio"]') as HTMLAudioElement
const emit = (type: string): boolean => audio().dispatchEvent(new Event(type))
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms)

const start = async (source: 'server' | 'address' = 'server', random = () => 0.5) => {
  player = createLiveMassPlayer({ getStatus, getTicket, getBaseUrl: () => 'https://app.example.org' }, random)
  if (source === 'address') player.pair({ source, address: TUNNEL })
  player.listen()
  await advance(0)
  expect(player.state.value).toBe('playing')
  tries = []
  return player
}

/** Nadajnik traci internet: Icecast albo tunel rozłącza słuchaczy. */
const breakOff = (): void => {
  onAir = false
  emit('error')
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  onAir = true
  blocked = false
  tries = []
  ready = 4
  getStatus.mockReset().mockImplementation(async () => ({ ok: true, data: { live: onAir, mode: 'machine' } }))
  getTicket.mockReset().mockResolvedValue({
    ok: true,
    data: { ticket: 't', streamUrl: '/live/msza.mp3?ticket=t', expiresAt: '2026-12-29T10:05:00Z' },
  })
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockImplementation(() => ready)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => {
    if (audio().src.startsWith('blob:')) return
    tries.push(Date.now())
    if (blocked) throw new DOMException('brak gestu', 'NotAllowedError')
    if (!onAir) {
      emit('error')
      throw new DOMException('brak źródła', 'NotSupportedError')
    }
    emit('playing')
  })
})

afterEach(() => {
  player?.dispose()
  player = null
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('przerwa nadajnika (#958)', () => {
  it.each([
    ['server', 20],
    ['server', 60],
    ['server', 120],
    ['address', 20],
    ['address', 60],
    ['address', 120],
  ] as const)('źródło %s: po przerwie %i s gra dalej bez dotykania ekranu', async (source, seconds) => {
    const p = await start(source)
    breakOff()
    await advance(seconds * 1_000)
    expect(p.state.value).toBe('reconnecting')
    onAir = true
    await advance(20_000)
    expect(p.state.value).toBe('playing')
  })

  it('odstępy rosną 3, 5, 10, 15 s i dalej nie rosną', async () => {
    await start()
    const dropped = Date.now()
    breakOff()
    await advance(65_000)
    expect(tries.map((at) => at - dropped)).toEqual([3_000, 8_000, 18_000, 33_000, 48_000, 63_000])
  })

  it.each([
    [0, [2_100, 3_500, 7_000, 10_500, 10_500]],
    [1, [3_900, 6_500, 13_000, 19_500, 19_500]],
  ])('losowość %i przesuwa odstępy o 30%%', async (value, expected) => {
    await start('server', () => value)
    let previous = Date.now()
    breakOff()
    await advance(65_000)
    const gaps = tries.slice(0, 5).map((at) => {
      const gap = at - previous
      previous = at
      return gap
    })
    expect(gaps).toEqual(expected)
  })

  it('koniec transmisji: próby ustają po limicie, bez błędu i bez timerów', async () => {
    const p = await start()
    breakOff()
    await advance(LIMIT_MS - 1_000)
    expect(p.state.value).toBe('reconnecting')
    await advance(21_000)
    expect(p.state.value).toBe('idle')
    expect(p.live.value).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('koniec transmisji przez tunel: próby ustają po limicie z błędem, bo strona nie zna statusu', async () => {
    const p = await start('address')
    breakOff()
    await advance(LIMIT_MS + 20_000)
    expect(p.state.value).toBe('error')
    expect(getStatus).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('status „na żywo” utrzymuje próby dłużej niż limit, a brak odpowiedzi API ich nie przedłuża', async () => {
    const p = await start()
    getStatus.mockResolvedValue({ ok: true, data: { live: true, mode: 'machine' } })
    breakOff()
    await advance(3 * LIMIT_MS)
    expect(p.state.value).toBe('reconnecting')

    getStatus.mockResolvedValue({ ok: false })
    await advance(LIMIT_MS + 40_000)
    expect(p.state.value).toBe('error')
  })

  it.each(['server', 'address'] as const)('źródło %s: Zatrzymaj kończy próby od razu', async (source) => {
    const p = await start(source)
    breakOff()
    await advance(30_000)
    p.stop()
    expect(p.state.value).toBe('idle')
    expect(vi.getTimerCount()).toBe(0)
    tries = []
    onAir = true
    window.dispatchEvent(new Event('online'))
    document.dispatchEvent(new Event('visibilitychange'))
    await p.refreshStatus()
    await advance(LIMIT_MS)
    expect(tries).toEqual([])
    expect(p.state.value).toBe('idle')
  })

  it('usunięcie odtwarzacza w trakcie prób nie zostawia timerów', async () => {
    const p = await start()
    breakOff()
    await advance(30_000)
    p.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('po limicie status „na żywo” sam wznawia dźwięk', async () => {
    const p = await start()
    breakOff()
    await advance(LIMIT_MS + 20_000)
    await p.refreshStatus()
    expect(p.state.value).toBe('idle')
    onAir = true
    await p.refreshStatus()
    await advance(0)
    expect(p.state.value).toBe('playing')
  })

  it('następna msza po kilku godzinach nie włącza dźwięku sama', async () => {
    const p = await start()
    breakOff()
    await advance(LIMIT_MS + 20_000)
    vi.setSystemTime(Date.now() + 31 * 60_000)
    onAir = true
    await p.refreshStatus()
    await advance(0)
    expect(p.live.value).toBe(true)
    expect(p.state.value).toBe('idle')
  })

  it('zablokowany dźwięk po wznowieniu: jedna próba, potem błąd z czynnym przyciskiem Słuchaj', async () => {
    const p = await start()
    breakOff()
    await advance(LIMIT_MS + 20_000)
    tries = []
    onAir = true
    blocked = true
    await p.refreshStatus()
    await advance(0)
    expect(p.state.value).toBe('error')
    expect(p.live.value).toBe(true)
    await p.refreshStatus()
    await advance(LIMIT_MS)
    expect(tries).toHaveLength(1)
  })

  it.each(['server', 'address'] as const)(
    'źródło %s: iPhone uśpił stronę na dłużej niż limit, odblokowanie ekranu wznawia dźwięk',
    async (source) => {
      const p = await start(source)
      breakOff()
      vi.setSystemTime(Date.now() + 2 * LIMIT_MS)
      // Po uśpieniu zaległy timer rusza przed `visibilitychange`, a sieci jeszcze nie ma.
      await advance(3_000)
      expect(p.state.value).not.toBe('reconnecting')
      onAir = true
      document.dispatchEvent(new Event('visibilitychange'))
      await advance(0)
      expect(p.state.value).toBe('playing')
    },
  )

  it('powrót do karty ze starym adresem tunelu to jedna próba, nie kolejne 3 minuty', async () => {
    const p = await start('address')
    breakOff()
    await advance(LIMIT_MS + 20_000)
    tries = []
    document.dispatchEvent(new Event('visibilitychange'))
    await advance(60_000)
    expect(tries).toHaveLength(1)
    expect(p.state.value).toBe('error')
  })
})

it('odmowa grania w trakcie rozmowy nie kończy prób', async () => {
  const { state } = await start()
  // Rozmowa zaczyna się po zerwaniu, więc element nie zgłasza pauzy.
  emit('error')
  blocked = true
  await advance(60_000)
  expect(state.value).toBe('reconnecting')
  blocked = false
  await advance(20_000)
  expect(state.value).toBe('playing')
})

it('odmowa grania w trakcie rozmowy nie kończy prób także przy HLS', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe')
  const { state } = await start('address')
  expect(audio().src).toContain('live.m3u8')
  emit('error')
  blocked = true
  await advance(20_000)
  expect(state.value).toBe('reconnecting')
  blocked = false
  await advance(20_000)
  expect(state.value).toBe('playing')
  expect(audio().src).toContain('live.m3u8')
})

it('ekran odblokowany w trakcie rozmowy nie zużywa jedynej próby adresu tunelu', async () => {
  const { state } = await start('address')
  emit('error')
  blocked = true
  await advance(LIMIT_MS + 20_000)
  expect(state.value).toBe('error')
  document.dispatchEvent(new Event('visibilitychange'))
  await advance(0)
  expect(state.value).toBe('error')
  blocked = false
  document.dispatchEvent(new Event('visibilitychange'))
  await advance(0)
  expect(state.value).toBe('playing')
})

it('stała odmowa grania kończy próby po pół godzinie', async () => {
  const { state } = await start()
  emit('error')
  blocked = true
  await advance(31 * 60_000)
  expect(state.value).toBe('error')
  tries = []
  await advance(31 * 60_000)
  expect(tries).toEqual([])
})

it('strumień zerwany w trakcie rozmowy łączy się po niej od nowa', async () => {
  const { state } = await start()
  emit('pause')
  expect(state.value).toBe('paused')
  emit('play')
  emit('waiting')
  await advance(60_000)
  expect(state.value).toBe('playing')
  expect(getTicket).toHaveBeenCalledTimes(2)
})

it('resztka dźwięku po rozmowie nie kończy prób, gdy sieci jeszcze nie ma', async () => {
  const { state } = await start()
  emit('error')
  let answer: (result: { ok: false }) => void = () => {}
  getTicket.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
  await advance(3_000)
  emit('playing')
  answer({ ok: false })
  await advance(0)
  expect(state.value).toBe('reconnecting')
  await advance(3_000)
  expect(state.value).toBe('playing')
})

describe('cisza bez zdarzenia przeglądarki (Firefox, Safari)', () => {
  it('połączenie zamiera po zdarzeniu stalled: po 8 s ciszy łączy się od nowa', async () => {
    const { state } = await start()
    // Zapas dogrywa jeszcze chwilę po `stalled`, a potem Firefox nie zgłasza już nic.
    emit('stalled')
    await advance(1_000)
    emit('timeupdate')
    // Ostatni ułamek zapasu dogrywa już bez zdarzenia.
    audio().currentTime = 0.3
    await advance(STALLED_GRACE_MS - 1)
    expect(state.value).toBe('playing')
    await advance(1)
    expect(state.value).toBe('reconnecting')
    await advance(3_000)
    expect(state.value).toBe('playing')
    expect(getTicket).toHaveBeenCalledTimes(2)
  })

  it('rzadkie zdarzenia przy grającym dźwięku nie zrywają połączenia', async () => {
    const { state } = await start()
    emit('timeupdate')
    audio().currentTime = 5
    await advance(STALLED_GRACE_MS + 1_000)
    expect(state.value).toBe('playing')
    expect(getTicket).toHaveBeenCalledTimes(1)
  })

  it.each(['pause', 'stop'] as const)('%s kończy pilnowanie ciszy', async (action) => {
    const p = await start()
    emit('timeupdate')
    p[action]()
    emit('timeupdate')
    await advance(STALLED_GRACE_MS * 2)
    expect(tries).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })
})

it('po rozmowie gra bieżący dźwięk, a nie zaległy z zapasu', async () => {
  const { state } = await start()
  emit('pause')
  await advance(60_000)
  // iPhone sam wznawia element, który ma jeszcze stary zapas.
  emit('play')
  emit('playing')
  await advance(0)
  expect(state.value).toBe('playing')
  expect(getTicket).toHaveBeenCalledTimes(2)
  expect(tries).toHaveLength(1)
})

it('starszy nadawca: spóźnione playing starego źródła po rozmowie nie blokuje zwykłego strumienia', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe')
  // Nadawca bez listy HLS odrzuca ją za każdym razem, więc gra zwykły strumień.
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => {
    if (audio().src.startsWith('blob:')) return
    if (audio().src.includes('.m3u8')) throw new DOMException('brak listy', 'NotSupportedError')
    emit('playing')
  })
  player = createLiveMassPlayer(
    { getStatus, getTicket, getBaseUrl: () => 'https://app.example.org' },
    () => 0.5,
  )
  player.pair({ source: 'address', address: TUNNEL })
  player.listen()
  await advance(60_000)
  expect(player.state.value).toBe('playing')
  emit('pause')
  await advance(20_000)
  emit('play')
  // WebKit oddaje jeszcze zdarzenie starego źródła, choć nowe nie ma danych.
  ready = 0
  emit('playing')
  ready = 4
  await advance(60_000)
  expect(player.state.value).toBe('playing')
  expect(audio().src).toBe(TUNNEL)
})

it('po rozmowie nieudane pierwsze połączenie nie kończy odtwarzania', async () => {
  const { state } = await start()
  const ticket = await getTicket()
  getTicket.mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(ticket), 600)))
  // Firefox odrzuca `play()`, zanim zgłosi `error`.
  vi.mocked(audio().play).mockImplementationOnce(async () => {
    throw new DOMException('404', 'NotSupportedError')
  })
  emit('pause')
  await advance(20_000)
  emit('play')
  // Stary zapas gra jeszcze, gdy odtwarzacz czeka na bilet.
  emit('playing')
  await advance(600)
  expect(state.value).toBe('reconnecting')
  await advance(10_000)
  expect(state.value).toBe('playing')
})
