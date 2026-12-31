/**
 * Własności odtwarzacza mszy sprawdzane losowymi ciągami zdarzeń (ADR-0161).
 *
 * 1. Po „Zatrzymaj” i po pauzie słuchacza nic nie gra, nie ma timerów ani nowych połączeń,
 *    cokolwiek zrobi potem sieć, system albo karta.
 * 2. Trwa najwyżej jeden ciąg prób: kolejne połączenia dzielą co najmniej 3 s.
 * 3. Dźwięku, który gra bez przeszkód, odtwarzacz sam nie przerywa.
 * 4. Gdy transmisji nie ma, próby kończą się po limicie i nie zostawiają timerów.
 * 5. Gdy słuchacz chce słuchać, a sieć i transmisja wróciły, dźwięk wraca bez dotykania ekranu.
 *    Wyjątek: rozmowa trwająca w chwili, gdy po limicie prób wraca transmisja z serwera.
 * 6. Po krótkiej przerwie wraca także wtedy, gdy przeglądarka nie zgłosiła powrotu sieci.
 *
 * Przy błędzie fast-check wypisuje ziarno i najkrótszy ciąg. Szersze szukanie: FC_SEED i FC_RUNS.
 */
import * as fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLiveMassPlayer } from './useLiveMassPlayer'

const TUNNEL = 'https://tunel.example.org/s/tok/stream.mp3'
const LIMIT_MS = 180_000
const FIRST_RETRY_MS = 3_000

const media = vi.hoisted(() => ({ used: false, opened: 0, closed: new Set<string>() }))
vi.mock('./mp3MediaSource', () => ({
  needsMediaSource: () => media.used,
  openMp3Stream: () => {
    const src = `blob:mp3-${++media.opened}`
    return { src, close: () => media.closed.add(src) }
  },
}))

type Kind = 'server' | 'media' | 'address'
type Step =
  | { do: 'listen' | 'pause' | 'stop' | 'systemPlay' | 'hide' | 'show' | 'status' }
  | { do: 'systemPause'; blocks: boolean }
  | {
      do: 'broadcast' | 'network'
      on: boolean
      signal: 'error' | 'ended' | 'stalled' | 'waiting'
      quiet?: boolean
    }
  | { do: 'api'; ok: boolean }
  | { do: 'wait'; ms: number }

/** Telefon, sieć i nadajnik: tyle, ile z zachowania przeglądarki widzi odtwarzacz. */
class World {
  onAir = true
  online = true
  apiOk = true
  hidden = false
  /** System przerwał dźwięk (rozmowa) i sam go wznowi. */
  heldBySystem = false
  /** Próby ustały i dźwięk jeszcze nie wrócił. */
  private gaveUp = false
  /** W trakcie rozmowy system odmawia grania. */
  private blocks = false
  /** Adres, który grał przed rozmową: tylko jego system wznowi. */
  private heldSrc = ''
  /** Przeglądarka zgłosiła kłopot z tym połączeniem. */
  private broken = false
  /** Element po zdarzeniu `error`: nic już nie zagra bez nowego adresu, więc system go nie pauzuje. */
  private failed = false
  /** Ostatnie polecenie słuchacza to „Słuchaj”. */
  wanted = false
  /** Chwile próśb o połączenie: bilet przy serwerze, strumień przy tunelu. */
  tries: number[] = []
  /** Timery świata, nie odtwarzacza. */
  pending = 0
  paused = true
  private loaded = ''
  readonly player: ReturnType<typeof createLiveMassPlayer>

  constructor(
    readonly kind: Kind,
    private readonly latency: number,
  ) {
    media.used = kind === 'media'
    this.fakeBrowser()
    this.player = createLiveMassPlayer(
      {
        getStatus: () =>
          this.reply(() =>
            this.reachable && this.apiOk
              ? { ok: true as const, data: { live: this.onAir, mode: 'machine' as const } }
              : { ok: false as const },
          ),
        getTicket: () => {
          this.tries.push(Date.now())
          return this.reply(() =>
            this.reachable && this.apiOk
              ? {
                  ok: true as const,
                  data: { ticket: 't', streamUrl: '/live/msza.mp3', expiresAt: '2026-12-31T10:05:00Z' },
                }
              : { ok: false as const },
          )
        },
        getBaseUrl: () => 'https://app.example.org',
      },
      () => 0.5,
    )
    if (kind === 'address') this.player.pair({ source: 'address', address: TUNNEL })
  }

  get reachable(): boolean {
    return this.online
  }
  get healthy(): boolean {
    return this.online && this.onAir && this.apiOk
  }
  /** Timery samego odtwarzacza. */
  get timers(): number {
    return vi.getTimerCount() - this.pending
  }

  private get el(): HTMLAudioElement | null {
    return document.querySelector('[data-testid="live-mass-audio"]')
  }

  private reply<T>(answer: () => T): Promise<T> {
    return new Promise((resolve) => {
      this.pending++
      setTimeout(() => {
        this.pending--
        resolve(answer())
      }, this.latency)
    })
  }

  /** Zdarzenie przychodzi po chwili i przepada, gdy element dostał w tym czasie inny adres. */
  private emit(type: string): void {
    const src = this.loaded
    queueMicrotask(() => {
      if (this.loaded === src) this.el?.dispatchEvent(new Event(type))
    })
  }

  private fakeBrowser(): void {
    const proto = HTMLMediaElement.prototype
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => this.hidden)
    vi.spyOn(proto, 'canPlayType').mockReturnValue('')
    vi.spyOn(proto, 'readyState', 'get').mockReturnValue(4)
    vi.spyOn(proto, 'paused', 'get').mockImplementation(() => this.paused)
    vi.spyOn(proto, 'error', 'get').mockImplementation(() =>
      this.failed ? ({ code: 2 } as MediaError) : null,
    )
    vi.spyOn(proto, 'load').mockImplementation(() => {
      this.loaded = ''
      this.paused = true
    })
    vi.spyOn(proto, 'pause').mockImplementation(() => {
      if (this.paused) return
      this.paused = true
      this.emit('pause')
    })
    vi.spyOn(proto, 'play').mockImplementation(() => this.play())
  }

  private async play(): Promise<void> {
    const src = this.el!.src
    if (src !== this.loaded) this.paused = true
    this.failed = false
    this.loaded = src
    if (this.heldBySystem && this.blocks) {
      this.paused = true
      throw new DOMException('trwa rozmowa', 'NotAllowedError')
    }
    if (this.paused) this.emit('play')
    this.paused = false
    // Cichy dźwięk, którym odtwarzacz prosi o zgodę na granie.
    if (src.startsWith('blob:') && !src.startsWith('blob:mp3')) return
    if (this.kind === 'address') this.tries.push(Date.now())
    const works = await this.reply(() => this.online && this.onAir)
    if (this.loaded !== src || this.paused) throw new DOMException('przerwane', 'AbortError')
    if (!works) {
      this.failed = true
      this.emit('error')
      throw new DOMException('brak źródła', 'NotSupportedError')
    }
    this.broken = false
    this.emit('playing')
  }

  /** Zerwanie: przeglądarka zgłasza je różnie, zależnie od sieci i systemu. */
  private breakSound(signal: string): void {
    if (!this.loaded || (this.paused && !this.heldBySystem)) return
    this.broken = true
    if (signal === 'error') this.failed = true
    this.emit(signal)
    if (signal === 'waiting') this.starve()
  }

  /** Brak danych: zwykły strumień przeglądarka po 3 s zgłasza jako `stalled`, MediaSource nie. */
  private starve(): void {
    if (this.kind === 'media') return
    const src = this.loaded
    this.pending++
    setTimeout(() => {
      this.pending--
      if (this.loaded === src && this.broken && !this.failed) this.emit('stalled')
    }, 3_000)
  }

  async run(step: Step): Promise<void> {
    switch (step.do) {
      case 'listen':
        this.wanted = true
        this.heldBySystem = false
        this.player.listen()
        break
      case 'pause':
      case 'stop':
        this.wanted = false
        this.heldBySystem = false
        this.player[step.do]()
        break
      case 'systemPause':
        if (this.heldBySystem) break
        // Rozmowa może się zacząć także wtedy, gdy nic nie gra: wtedy nie ma zdarzenia `pause`.
        this.heldBySystem = true
        this.blocks = step.blocks
        this.heldSrc = ''
        if (this.paused || !this.loaded || this.failed) break
        this.heldSrc = this.loaded
        this.paused = true
        this.emit('pause')
        break
      case 'systemPlay':
        if (!this.heldBySystem) break
        this.heldBySystem = false
        if (!this.loaded || !this.paused || this.failed || this.loaded !== this.heldSrc) break
        this.paused = false
        this.emit('play')
        this.emit(this.broken ? 'waiting' : 'playing')
        if (this.broken) this.starve()
        break
      case 'broadcast':
        this.onAir = step.on
        if (!step.on) this.breakSound(step.signal)
        break
      case 'network':
        this.online = step.on
        if (!step.on) this.breakSound(step.signal)
        // Przy słabym zasięgu przeglądarka nie zgłasza powrotu sieci.
        else if (!step.quiet) window.dispatchEvent(new Event('online'))
        break
      case 'api':
        this.apiOk = step.ok
        break
      case 'hide':
      case 'show':
        this.hidden = step.do === 'hide'
        document.dispatchEvent(new Event('visibilitychange'))
        break
      case 'status':
        void this.player.refreshStatus()
        break
      case 'wait':
        await vi.advanceTimersByTimeAsync(step.ms)
    }
    await vi.advanceTimersByTimeAsync(0)
    const state = this.player.state.value
    if (state === 'playing') this.gaveUp = false
    else if (state === 'idle' || state === 'error') this.gaveUp = true
  }

  /**
   * Gdy próby ustały po limicie, status serwera wznawia dźwięk jeden raz, a po odmowie zostaje
   * przycisk „Słuchaj” (test „zablokowany dźwięk po wznowieniu”). Od końca prób do powrotu dźwięku
   * rozmowy więc nie ma.
   */
  get noCalls(): boolean {
    return this.kind !== 'address' && this.gaveUp
  }

  /** Gra i nic w świecie tego nie zakłóca. */
  get undisturbed(): boolean {
    return this.player.state.value === 'playing' && this.healthy && !this.paused && !this.broken
  }
}

const call: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ do: fc.constant('systemPause' as const), blocks: fc.boolean() }),
  fc.record({ do: fc.constant('systemPlay' as const) }),
)

const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ do: fc.constant('listen' as const) }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constantFrom('pause' as const, 'stop' as const) }) },
  {
    weight: 5,
    arbitrary: call,
  },
  {
    weight: 7,
    arbitrary: fc.record({
      do: fc.constantFrom('broadcast' as const, 'network' as const),
      on: fc.boolean(),
      signal: fc.constantFrom('error' as const, 'ended' as const, 'stalled' as const, 'waiting' as const),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('api' as const), ok: fc.boolean() }) },
  {
    weight: 3,
    arbitrary: fc.record({ do: fc.constantFrom('hide' as const, 'show' as const, 'status' as const) }),
  },
  {
    weight: 8,
    arbitrary: fc.record({
      do: fc.constant('wait' as const),
      ms: fc.constantFrom(50, 1_000, 3_000, 14_000, 60_000, 200_000),
    }),
  },
)

const settings = {
  seed: Number(process.env.FC_SEED ?? 20261230),
  numRuns: Number(process.env.FC_RUNS ?? 300),
}
// Setki przebiegów trwają na wolnym komputerze dłużej niż domyślny limit czasu testu.
const options = { timeout: process.env.FC_RUNS ? 600_000 : 60_000 }

const inWorld = async (kind: Kind, latency: number, check: (world: World) => Promise<void>) => {
  vi.useFakeTimers()
  localStorage.clear()
  media.closed.clear()
  const world = new World(kind, latency)
  try {
    await check(world)
  } finally {
    world.player.dispose()
    vi.useRealTimers()
    vi.restoreAllMocks()
  }
}

describe.each(['server', 'media', 'address'] as const)(
  'własności odtwarzacza, źródło %s',
  options,
  (kind) => {
    afterEach(() => {
      vi.useRealTimers()
      vi.restoreAllMocks()
    })

    const sequences = [fc.constantFrom(0, 200, 4_000), fc.array(step, { maxLength: 20 })] as const

    it('słucha poleceń i nie łączy się na zapas przy dowolnym ciągu zdarzeń', async () => {
      await fc.assert(
        fc.asyncProperty(...sequences, async (latency, steps) => {
          await inWorld(kind, latency, async (world) => {
            let last: Step | undefined
            for (const next of steps) {
              const steady = next.do === 'wait' && world.undisturbed
              // Próba po wznowieniu przez system liczy się razem z tymi, które przyjdą po niej.
              if (last?.do !== 'systemPlay' || next.do !== 'wait') world.tries = []
              last = next
              const failed = world.player.state.value === 'error'
              await world.run(next)
              const { state } = world.player
              if (!world.wanted) {
                // Pauza po nieudanych próbach nie chowa komunikatu o błędzie.
                expect(failed ? ['idle', 'paused', 'error'] : ['idle', 'paused']).toContain(state.value)
                expect(world.paused, 'cisza').toBe(true)
                expect(world.timers, 'timery').toBe(0)
                expect(world.tries, 'połączenia').toEqual([])
              }
              if (steady) {
                expect(state.value).toBe('playing')
                expect(world.tries, 'dźwięk gra dalej').toEqual([])
              }
              if (next.do === 'wait') {
                const gaps = world.tries.slice(1).map((at, i) => at - world.tries[i]!)
                expect(Math.min(FIRST_RETRY_MS, ...gaps), 'odstęp prób').toBe(FIRST_RETRY_MS)
              }
            }
          })
        }),
        settings,
      )
    })

    it('bez transmisji kończy próby po limicie', async () => {
      await fc.assert(
        fc.asyncProperty(...sequences, async (latency, steps) => {
          await inWorld(kind, latency, async (world) => {
            for (const next of steps) await world.run(next)
            await world.run({ do: 'broadcast', on: false, signal: 'error' })
            await world.run({ do: 'wait', ms: 2 * LIMIT_MS })
            expect(['connecting', 'reconnecting', 'playing']).not.toContain(world.player.state.value)
            expect(world.timers).toBe(0)
          })
        }),
        settings,
      )
    })

    it('wraca sam, gdy wróci sieć i transmisja', async () => {
      await fc.assert(
        fc.asyncProperty(...sequences, async (latency, steps) => {
          await inWorld(kind, latency, async (world) => {
            await world.run({ do: 'listen' })
            await world.run({ do: 'wait', ms: 14_000 })
            expect(world.player.state.value).toBe('playing')
            for (const next of steps) {
              // Bez poleceń słuchacza i bez długich przerw: po 30 minutach odtwarzacz ma milczeć.
              if (next.do === 'pause' || next.do === 'stop' || next.do === 'listen') continue
              if (world.noCalls && next.do === 'systemPause') continue
              await world.run(next)
              if (world.noCalls) await world.run({ do: 'systemPlay' })
            }
            await world.run({ do: 'show' })
            await world.run({ do: 'systemPlay' })
            await world.run({ do: 'api', ok: true })
            await world.run({ do: 'broadcast', on: true, signal: 'error' })
            await world.run({ do: 'network', on: true, signal: 'error' })
            await world.run({ do: 'wait', ms: 40_000 })
            expect(world.player.state.value).toBe('playing')
            expect(world.undisturbed, 'naprawdę gra').toBe(true)
          })
        }),
        settings,
      )
    })

    it('wraca sam po krótkiej przerwie bez zdarzenia o powrocie sieci', async () => {
      const interruption: fc.Arbitrary<Step> = fc.oneof(
        call,
        fc.record({
          do: fc.constant('network' as const),
          on: fc.boolean(),
          signal: fc.constantFrom('error' as const, 'ended' as const, 'stalled' as const, 'waiting' as const),
          quiet: fc.constant(true),
        }),
        fc.record({ do: fc.constant('wait' as const), ms: fc.constantFrom(50, 1_000, 14_000) }),
      )
      await fc.assert(
        fc.asyncProperty(sequences[0], fc.array(interruption, { maxLength: 8 }), async (latency, steps) => {
          await inWorld(kind, latency, async (world) => {
            await world.run({ do: 'listen' })
            await world.run({ do: 'wait', ms: 14_000 })
            for (const next of steps) await world.run(next)
            await world.run({ do: 'systemPlay' })
            await world.run({ do: 'wait', ms: 1_000 })
            await world.run({ do: 'network', on: true, signal: 'error', quiet: true })
            await world.run({ do: 'wait', ms: 40_000 })
            expect(world.player.state.value).toBe('playing')
            expect(world.undisturbed, 'naprawdę gra').toBe(true)
          })
        }),
        settings,
      )
    })
  },
)
