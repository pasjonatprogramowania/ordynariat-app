/**
 * Trwały odtwarzacz mszy (#617, ADR-0112): element audio poza widokiem,
 * Media Session, reconnect po zerwaniu i opcjonalny Wake Lock.
 */
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ok } from '@ordynariat/shared'

const harness = vi.hoisted(() => {
  const repos = { liveMass: { status: vi.fn(), ticket: vi.fn() } }
  const session = { isAuthenticated: true, loadRepos: async () => repos }
  return { repos, session }
})

vi.mock('@/stores/session', () => ({
  sessionClient: { url: 'https://app.example.org' },
  useSessionStore: () => harness.session,
}))

import { ADDRESS_KEY, RECONNECT_DELAY_MS, useLiveMassStore } from '../liveMass'
import {
  CATCHUP_DURATION_MS,
  CATCHUP_MIN_BUFFER_S,
  CATCHUP_RATE,
  CATCHUP_WARMUP_MS,
  HLS_REFUSALS,
  RECONNECT_LIMIT_MS,
  STALLED_GRACE_MS,
  TUNNEL_START_LIMIT_MS,
  TUNNEL_STREAM_GRACE_MS,
} from '@ordynariat/ui/composables/useLiveMassPlayer'

interface MetadataLike {
  title?: string
  artist?: string
  artwork?: Array<{ src: string; sizes: string; type: string }>
}

const mediaSession = {
  metadata: null as MetadataLike | null,
  playbackState: 'none' as MediaSessionPlaybackState,
  setActionHandler: vi.fn(),
}

let actions: Partial<Record<MediaSessionAction, (() => void) | null>> = {}
let wakeLockRequest: ReturnType<typeof vi.fn>
let wakeLockRelease: ReturnType<typeof vi.fn>
let store: ReturnType<typeof useLiveMassStore> | null = null

const createStore = (): ReturnType<typeof useLiveMassStore> => {
  store = useLiveMassStore()
  return store
}

const audio = (): HTMLAudioElement =>
  document.querySelector('[data-testid="live-mass-audio"]') as HTMLAudioElement

const setHidden = (hidden: boolean): void => {
  Object.defineProperty(document, 'hidden', { value: hidden, configurable: true })
}

const installWakeLock = (): void => {
  wakeLockRelease = vi.fn()
  wakeLockRequest = vi.fn().mockResolvedValue({
    release: wakeLockRelease,
    addEventListener: vi.fn(),
  })
  Object.defineProperty(navigator, 'wakeLock', {
    value: { request: wakeLockRequest },
    configurable: true,
  })
}

const removeWakeLock = (): void => {
  delete (navigator as unknown as Record<string, unknown>).wakeLock
}

const play = vi.fn<() => Promise<void>>()
const pause = vi.fn()

beforeEach(() => {
  // Środek przedziału: odstępy bez losowej zmiany.
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  setActivePinia(createPinia())
  setHidden(false)
  harness.repos.liveMass.status.mockReset().mockResolvedValue(ok({ live: true, mode: 'machine' }))
  harness.repos.liveMass.ticket.mockReset().mockResolvedValue(
    ok({
      ticket: 't1',
      streamUrl: '/live/msza.mp3?ticket=t1',
      expiresAt: '2026-12-21T10:05:00Z',
    }),
  )

  actions = {}
  mediaSession.metadata = null
  mediaSession.playbackState = 'none'
  mediaSession.setActionHandler
    .mockReset()
    .mockImplementation((action: MediaSessionAction, handler: (() => void) | null) => {
      actions[action] = handler
    })
  Object.defineProperty(navigator, 'mediaSession', {
    value: mediaSession,
    configurable: true,
  })
  class MediaMetadataStub {
    title = ''
    artist = ''
    artwork: MetadataLike['artwork'] = []
    constructor(init: MetadataLike = {}) {
      this.title = init.title ?? ''
      this.artist = init.artist ?? ''
      this.artwork = init.artwork ?? []
    }
  }
  vi.stubGlobal('MediaMetadata', MediaMetadataStub)
  installWakeLock()

  play.mockReset().mockResolvedValue(undefined)
  pause.mockReset()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play)
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pause)
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
})

afterEach(() => {
  store?.dispose()
  store = null
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('liveMass store - trwały odtwarzacz (#617)', () => {
  it('tworzy jeden ukryty element audio w body dopiero przy pierwszym użyciu', () => {
    const liveMass = createStore()
    expect(document.querySelector('[data-testid="live-mass-audio"]')).toBeNull()

    liveMass.listen()
    const el = audio()
    expect(el.parentElement).toBe(document.body)
    expect(el.getAttribute('preload')).toBe('none')
    expect(el.hasAttribute('playsinline')).toBe(true)
    expect(el.hasAttribute('webkit-playsinline')).toBe(true)
    expect(el.style.display).toBe('none')

    liveMass.listen()
    expect(document.querySelectorAll('[data-testid="live-mass-audio"]')).toHaveLength(1)
  })

  it('Słuchaj pobiera bilet i gra; Stop czyści źródło i stan', async () => {
    const liveMass = createStore()
    liveMass.listen()
    expect(play).toHaveBeenCalledTimes(1)
    expect(audio().src).toMatch(/^blob:/)
    expect(audio().muted).toBe(true)

    await flushPromises()
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(1)
    expect(audio().src).toBe('https://app.example.org/live/msza.mp3?ticket=t1')
    expect(audio().muted).toBe(false)
    expect(play).toHaveBeenCalledTimes(2)

    audio().dispatchEvent(new Event('playing'))
    expect(liveMass.state).toBe('playing')
    expect(liveMass.listening).toBe(true)

    liveMass.stop()
    expect(pause).toHaveBeenCalled()
    expect(audio().getAttribute('src')).toBeNull()
    expect(liveMass.state).toBe('idle')
    expect(liveMass.listening).toBe(false)
  })

  it('iOS unlock: listen() w trybie server synchronicznie odblokowuje audio z blob: i ignoruje zdarzenia cichego klipu', async () => {
    const liveMass = createStore()
    liveMass.listen()

    // Synchronicznie przed pobraniem biletu: play() na blob:, muted true, connecting
    expect(play).toHaveBeenCalledTimes(1)
    expect(audio().src).toMatch(/^blob:/)
    expect(audio().muted).toBe(true)
    expect(liveMass.state).toBe('connecting')

    // Zdarzenia z cichego klipu odblokowującego są ignorowane
    audio().dispatchEvent(new Event('playing'))
    expect(liveMass.state).toBe('connecting')
    audio().dispatchEvent(new Event('ended'))
    expect(liveMass.state).toBe('connecting')

    // Po rozstrzygnięciu biletu: właściwy URL, odmutowanie, właściwe play()
    await flushPromises()
    expect(audio().src).toBe('https://app.example.org/live/msza.mp3?ticket=t1')
    expect(audio().muted).toBe(false)
    expect(play).toHaveBeenCalledTimes(2)

    // Właściwy strumień przełącza w 'playing'
    audio().dispatchEvent(new Event('playing'))
    expect(liveMass.state).toBe('playing')
  })

  it('stalled grace period: stalled nie zrywa od razu, a timeupdate/playing anuluje timer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const liveMass = createStore()
    liveMass.listen()
    await vi.advanceTimersByTimeAsync(0)
    audio().dispatchEvent(new Event('playing'))
    expect(liveMass.state).toBe('playing')

    // Pojedyncze stalled nie powoduje natychmiastowego reconnectu
    audio().dispatchEvent(new Event('stalled'))
    expect(liveMass.state).toBe('playing')
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(1)

    // Przed upływem STALLED_GRACE_MS przychodzi timeupdate
    await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS - 1_000)
    audio().dispatchEvent(new Event('timeupdate'))
    expect(liveMass.state).toBe('playing')

    // Po minięciu pierwotnego terminu nadal gra i brak nowego biletu
    await vi.advanceTimersByTimeAsync(2_000)
    expect(liveMass.state).toBe('playing')
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(1)

    // Kolejne stalled bez odzyskania bufora czeka pełne STALLED_GRACE_MS i wchodzi w reconnecting
    audio().dispatchEvent(new Event('stalled'))
    await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS - 1)
    expect(liveMass.state).toBe('playing')

    await vi.advanceTimersByTimeAsync(1)
    expect(liveMass.state).toBe('reconnecting')

    // Po RECONNECT_DELAY_MS pobiera bilet
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(2)
  })

  it('online po wyczerpaniu limitu czasu wznawia połączenie, a po stop() nie wznawia', async () => {
    vi.useFakeTimers()
    const liveMass = createStore()
    liveMass.listen()
    await vi.advanceTimersByTimeAsync(0)
    audio().dispatchEvent(new Event('playing'))

    // Telefon bez internetu dłużej niż limit: status też nie odpowiada.
    harness.repos.liveMass.status.mockResolvedValue({ ok: false })
    play.mockRejectedValue(new Error('offline'))
    audio().dispatchEvent(new Event('error'))
    expect(liveMass.state).toBe('reconnecting')
    await vi.advanceTimersByTimeAsync(RECONNECT_LIMIT_MS + 20_000)
    expect(liveMass.state).toBe('error')

    // Zdarzenie online po błędzie automatycznie wznawia connect()
    play.mockReset().mockResolvedValue(undefined)
    harness.repos.liveMass.ticket.mockClear()
    window.dispatchEvent(new Event('online'))
    expect(liveMass.state).toBe('reconnecting')
    await vi.advanceTimersByTimeAsync(0)
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(1)

    audio().dispatchEvent(new Event('playing'))
    expect(liveMass.state).toBe('playing')

    // Po jawnym stop() zdarzenie online NIE wznawia
    liveMass.stop()
    expect(liveMass.state).toBe('idle')
    window.dispatchEvent(new Event('online'))
    expect(liveMass.state).toBe('idle')
  })

  it('AbortError na cichej obietnicy unlock po przejęciu przez connect() nie kasuje audioUnlocked ani odtwarzania', async () => {
    let rejectUnlock: ((reason?: unknown) => void) | undefined
    const unlockPromise = new Promise<void>((_, reject) => {
      rejectUnlock = reject
    })

    // Pierwsze wywołanie play() (unlock) zwraca obietnicę, która zostanie odrzucona przez AbortError
    play.mockImplementationOnce(() => unlockPromise)
    // Drugie wywołanie play() (właściwy strumień po getTicket) działa poprawnie
    play.mockImplementationOnce(async () => {})

    const liveMass = createStore()
    liveMass.listen()

    expect(play).toHaveBeenCalledTimes(1)
    expect(audio().src).toMatch(/^blob:/)

    // connect() rozwiązuje getTicket() i przejmuje el zanim rozstrzygnie się unlockPromise
    await flushPromises()
    expect(audio().src).toBe('https://app.example.org/live/msza.mp3?ticket=t1')
    expect(audio().muted).toBe(false)
    expect(play).toHaveBeenCalledTimes(2)

    // Teraz unlock rzuca AbortError (ponieważ element zaczął ładować nowy src)
    const abortErr = new Error('The play() request was interrupted')
    abortErr.name = 'AbortError'
    rejectUnlock?.(abortErr)
    await flushPromises()

    // Stan nie powinien zostać zresetowany ani zmutowany
    expect(audio().muted).toBe(false)
    audio().dispatchEvent(new Event('playing'))
    expect(liveMass.state).toBe('playing')

    // Kolejne listen() bez stop() nie powtarza unlocka (audioUnlocked pozostało true)
    liveMass.listen()
    expect(play).toHaveBeenCalledTimes(2)
    await flushPromises()
    expect(play).toHaveBeenCalledTimes(3)
  })

  it('pause() wywołane zanim rozwiąże się getTicket() anuluje start strumienia', async () => {
    const liveMass = createStore()
    liveMass.listen()

    expect(play).toHaveBeenCalledTimes(1)
    expect(audio().src).toMatch(/^blob:/)
    expect(liveMass.state).toBe('connecting')

    // Użytkownik klika pause() zanim getTicket() wróci
    liveMass.pause()
    expect(liveMass.state).toBe('paused')
    expect(audio().getAttribute('src')).toBeNull()
    expect(audio().muted).toBe(false)

    // getTicket() kończy się w tle
    await flushPromises()

    // Po zakończeniu getTicket stan pozostaje paused, brak drugiego wywołania play() ze strumieniem
    expect(liveMass.state).toBe('paused')
    expect(play).toHaveBeenCalledTimes(1)
    expect(audio().getAttribute('src')).toBeNull()
  })

  it('Media Session: metadane z ikonami PWA oraz akcje play/pause/stop', async () => {
    const liveMass = createStore()
    liveMass.listen()
    await flushPromises()

    expect(mediaSession.metadata?.title).toBe('Msza na żywo')
    expect(mediaSession.metadata?.artist).toBe('Ordynariat Polowy WP')
    expect(mediaSession.metadata?.artwork).toEqual([
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ])
    expect(actions.play).toBeTypeOf('function')
    expect(actions.pause).toBeTypeOf('function')
    expect(actions.stop).toBeTypeOf('function')

    actions.play?.()
    await flushPromises()
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(2)

    audio().dispatchEvent(new Event('playing'))
    actions.pause?.()
    expect(mediaSession.playbackState).toBe('paused')
    expect(liveMass.state).toBe('paused')

    actions.stop?.()
    expect(mediaSession.playbackState).toBe('none')
    expect(liveMass.state).toBe('idle')
  })

  it('playbackState: playing po starcie, paused po zewnętrznej pauzie, none po stop', async () => {
    const liveMass = createStore()
    liveMass.listen()
    await flushPromises()
    audio().dispatchEvent(new Event('playing'))
    expect(mediaSession.playbackState).toBe('playing')

    // Przerwanie przez system (połączenie, słuchawki): shouldPlay zostaje, można wznowić.
    audio().dispatchEvent(new Event('pause'))
    expect(liveMass.state).toBe('paused')
    expect(mediaSession.playbackState).toBe('paused')

    liveMass.listen()
    await flushPromises()
    audio().dispatchEvent(new Event('playing'))
    liveMass.stop()
    expect(mediaSession.playbackState).toBe('none')

    // Pauza wywołana przez stop() nie wraca jako stan „paused”.
    audio().dispatchEvent(new Event('pause'))
    expect(liveMass.state).toBe('idle')
  })

  it('visibilitychange: ukrycie wstrzymuje polling, powrót wznawia i odświeża status', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const liveMass = createStore()
    liveMass.ensureStatusPolling()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(1)

    setHidden(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(1)

    setHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(3)
  })

  it('visibilitychange: po zwolnieniu pollingu powrót do karty nie odpytuje statusu', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const liveMass = createStore()
    liveMass.ensureStatusPolling()
    liveMass.releaseStatusPolling()

    setHidden(true)
    document.dispatchEvent(new Event('visibilitychange'))
    setHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(harness.repos.liveMass.status).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(30_000)
    expect(harness.repos.liveMass.status).not.toHaveBeenCalled()
  })

  it('visibilitychange: bez żądania pollingu powrót do karty nie odpytuje statusu', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    createStore()

    setHidden(true)
    document.dispatchEvent(new Event('visibilitychange'))
    setHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(harness.repos.liveMass.status).not.toHaveBeenCalled()
  })

  it('visibilitychange: żądanie pollingu zgłoszone w ukrytej karcie startuje po powrocie', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const liveMass = createStore()
    setHidden(true)
    liveMass.ensureStatusPolling()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(harness.repos.liveMass.status).not.toHaveBeenCalled()

    setHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(harness.repos.liveMass.status).toHaveBeenCalledTimes(2)
  })

  it('powrót do karty ponawia przerwane połączenie bez podwójnego reconnectu', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const liveMass = createStore()
    liveMass.listen()
    await vi.advanceTimersByTimeAsync(0)
    audio().dispatchEvent(new Event('playing'))
    audio().dispatchEvent(new Event('error'))
    expect(liveMass.state).toBe('reconnecting')

    setHidden(true)
    document.dispatchEvent(new Event('visibilitychange'))
    setHidden(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(2)
  })

  it('online ponawia połączenie po zerwaniu', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const liveMass = createStore()
    liveMass.listen()
    await vi.advanceTimersByTimeAsync(0)
    audio().dispatchEvent(new Event('playing'))
    audio().dispatchEvent(new Event('error'))
    expect(liveMass.state).toBe('reconnecting')

    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(2)

    await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(2)
  })

  it('tryb Serwer: zawieszone ponowne połączenie (stalled bez playing) ponawia i kończy się błędem', async () => {
    vi.useFakeTimers()
    const liveMass = createStore()
    liveMass.listen()
    await vi.advanceTimersByTimeAsync(0)
    audio().dispatchEvent(new Event('playing'))

    // Zerwanie i kolejna próba, która wisi bez `playing` ani `error`.
    harness.repos.liveMass.status.mockResolvedValue({ ok: false })
    const limit = Date.now() + RECONNECT_LIMIT_MS + 30_000
    play.mockImplementation(() => new Promise<void>(() => {}))
    audio().dispatchEvent(new Event('error'))
    expect(liveMass.state).toBe('reconnecting')

    while (liveMass.state === 'reconnecting' && Date.now() < limit) {
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
      audio().dispatchEvent(new Event('stalled'))
    }
    expect(liveMass.state).toBe('error')
  })

  it('tryb Serwer: ciche zawieszenie el.play() przy ponownym łączeniu bez zdarzenia stalled kończy się błędem', async () => {
    vi.useFakeTimers()
    const liveMass = createStore()
    liveMass.listen()
    await vi.advanceTimersByTimeAsync(0)
    audio().dispatchEvent(new Event('playing'))

    harness.repos.liveMass.status.mockResolvedValue({ ok: false })
    play.mockImplementation(() => new Promise<void>(() => {}))
    audio().dispatchEvent(new Event('error'))
    expect(liveMass.state).toBe('reconnecting')

    await vi.advanceTimersByTimeAsync(RECONNECT_LIMIT_MS + 30_000)
    expect(liveMass.state).toBe('error')
  })

  it('tryb Adres bez HLS po pierwszym dźwięku: zawieszone ponowne łączenie kończy się błędem', async () => {
    vi.useFakeTimers()
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
    const liveMass = createStore()
    liveMass.setSource('address')
    liveMass.setAddress('https://example.trycloudflare.com/live/abc123')
    liveMass.listen()
    await vi.advanceTimersByTimeAsync(0)
    audio().dispatchEvent(new Event('playing'))
    expect(liveMass.awaitingStart).toBe(false)

    const limit = Date.now() + RECONNECT_LIMIT_MS + 30_000
    play.mockImplementation(() => new Promise<void>(() => {}))
    audio().dispatchEvent(new Event('error'))
    expect(liveMass.state).toBe('reconnecting')

    while (liveMass.state === 'reconnecting' && Date.now() < limit) {
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
      audio().dispatchEvent(new Event('stalled'))
    }
    expect(liveMass.state).toBe('error')
  })

  it('tryb Serwer: playing przed końcem limitu stalled przy ponownym łączeniu anuluje timer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const liveMass = createStore()
    liveMass.listen()
    await vi.advanceTimersByTimeAsync(0)
    audio().dispatchEvent(new Event('playing'))

    play.mockImplementation(() => new Promise<void>(() => {}))
    audio().dispatchEvent(new Event('error'))
    await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
    audio().dispatchEvent(new Event('stalled'))
    await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS / 2)
    audio().dispatchEvent(new Event('playing'))
    await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS * 2)
    expect(liveMass.state).toBe('playing')
  })

  it('po limicie czasu bez statusu zerwanie kończy się błędem', async () => {
    vi.useFakeTimers()
    const liveMass = createStore()
    liveMass.listen()
    await vi.advanceTimersByTimeAsync(0)
    harness.repos.liveMass.status.mockResolvedValue({ ok: false })
    play.mockRejectedValue(new Error('offline'))
    audio().dispatchEvent(new Event('error'))
    expect(liveMass.state).toBe('reconnecting')
    await vi.advanceTimersByTimeAsync(RECONNECT_LIMIT_MS + 20_000)
    expect(liveMass.state).toBe('error')
  })

  it('sekwencja Chromium pause → ended po zerwaniu źródła wchodzi w reconnecting i wznawia', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const liveMass = createStore()
    liveMass.listen()
    await vi.advanceTimersByTimeAsync(0)
    audio().dispatchEvent(new Event('playing'))

    // Chromium emituje `pause` tuż przed `ended`, gdy Icecast zamknie strumień.
    audio().dispatchEvent(new Event('pause'))
    audio().dispatchEvent(new Event('ended'))
    expect(liveMass.state).toBe('reconnecting')

    await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(2)
    audio().dispatchEvent(new Event('playing'))
    expect(liveMass.state).toBe('playing')
  })

  it('jawne pause() (Media Session) nie uruchamia auto-reconnectu po ended/stalled', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const liveMass = createStore()
    liveMass.listen()
    await vi.advanceTimersByTimeAsync(0)
    audio().dispatchEvent(new Event('playing'))

    liveMass.pause()
    expect(liveMass.state).toBe('paused')
    audio().dispatchEvent(new Event('ended'))
    audio().dispatchEvent(new Event('stalled'))
    expect(liveMass.state).toBe('paused')

    await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS * 2)
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(1)
  })

  it('odrzucone play() w trakcie ponownego łączenia próbuje dalej aż do limitu', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const liveMass = createStore()
    liveMass.listen()
    await vi.advanceTimersByTimeAsync(0)
    audio().dispatchEvent(new Event('playing'))

    play.mockRejectedValueOnce(new Error('stream unavailable'))
    audio().dispatchEvent(new Event('ended'))
    expect(liveMass.state).toBe('reconnecting')

    await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
    expect(liveMass.state).toBe('reconnecting')

    await vi.advanceTimersByTimeAsync(5_000)
    expect(harness.repos.liveMass.ticket).toHaveBeenCalledTimes(3)
    audio().dispatchEvent(new Event('playing'))
    expect(liveMass.state).toBe('playing')
  })

  it('Wake Lock: setKeepAwake(true) prosi o blokadę ekranu, stop ją zwalnia', async () => {
    const liveMass = createStore()
    expect(liveMass.wakeLockSupported).toBe(true)
    liveMass.listen()
    await flushPromises()
    audio().dispatchEvent(new Event('playing'))

    liveMass.setKeepAwake(true)
    await flushPromises()
    expect(wakeLockRequest).toHaveBeenCalledWith('screen')

    liveMass.stop()
    expect(wakeLockRelease).toHaveBeenCalled()
  })

  it('Wake Lock: bez wsparcia przeglądarki przełącznik jest niedostępny i nic nie wybucha', () => {
    removeWakeLock()
    const liveMass = createStore()
    expect(liveMass.wakeLockSupported).toBe(false)
    expect(() => liveMass.setKeepAwake(true)).not.toThrow()
  })

  it('źródło Adres: zapamiętuje HTTPS, odrzuca http i czyści wpis', async () => {
    const liveMass = createStore()
    liveMass.setSource('address')
    liveMass.address = 'http://tunel.example.org'
    liveMass.listen()
    expect(liveMass.addressError).toBe(true)
    expect(liveMass.state).toBe('error')
    expect(play).not.toHaveBeenCalled()

    liveMass.address = 'https://tunel.example.org/s/tok/stream.mp3'
    liveMass.listen()
    await flushPromises()
    expect(localStorage.getItem(ADDRESS_KEY)).toBe('https://tunel.example.org/s/tok/stream.mp3')
    expect(audio().src).toBe('https://tunel.example.org/s/tok/stream.mp3')

    liveMass.clearAddress()
    expect(liveMass.address).toBe('')
    expect(localStorage.getItem(ADDRESS_KEY)).toBeNull()
  })

  it('pair (ADR-0114): adres z kodu QR zatrzymuje stary strumień, ustawia źródło Adres i zapamiętuje adres', async () => {
    const liveMass = createStore()
    liveMass.listen()
    await flushPromises()
    expect(liveMass.listening).toBe(true)

    liveMass.pair({ source: 'address', address: 'https://tunel.example.org/s/qr/stream.mp3' })
    expect(liveMass.state).toBe('idle')
    expect(liveMass.source).toBe('address')
    expect(liveMass.address).toBe('https://tunel.example.org/s/qr/stream.mp3')
    expect(liveMass.addressError).toBe(false)
    expect(localStorage.getItem(ADDRESS_KEY)).toBe('https://tunel.example.org/s/qr/stream.mp3')

    liveMass.pair({ source: 'server' })
    expect(liveMass.source).toBe('server')
    expect(localStorage.getItem(ADDRESS_KEY)).toBe('https://tunel.example.org/s/qr/stream.mp3')
  })

  describe('tunel w krótkich porcjach (ADR-0144)', () => {
    const STREAM = 'https://tunel.example.org/s/tok/stream.mp3'
    const PLAYLIST = /^https:\/\/tunel\.example\.org\/s\/tok\/live\.m3u8\?s=[a-z0-9]+$/
    const unsupported = () => new DOMException('brak źródła', 'NotSupportedError')

    const listenTo = async (address: string, hls: CanPlayTypeResult = 'maybe') => {
      vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue(hls)
      const liveMass = createStore()
      liveMass.pair({ source: 'address', address })
      liveMass.listen()
      await flushPromises()
      return liveMass
    }

    it('gra listę porcji, gdy przeglądarka zna HLS, a zapamiętuje stary adres', async () => {
      await listenTo(STREAM)
      expect(audio().src).toMatch(PLAYLIST)
      expect(play).toHaveBeenCalledTimes(1)
      expect(localStorage.getItem(ADDRESS_KEY)).toBe(STREAM)
    })

    it('ponowne łączenie zachowuje numer słuchacza', async () => {
      vi.useFakeTimers()
      await listenTo(STREAM)
      const first = audio().src
      audio().dispatchEvent(new Event('playing'))
      audio().dispatchEvent(new Event('error'))
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
      expect(play).toHaveBeenCalledTimes(2)
      expect(audio().src).toBe(first)
    })

    it('bez HLS i dla obcych adresów gra adres bez zmian', async () => {
      await listenTo(STREAM, '')
      expect(audio().src).toBe(STREAM)
      store?.dispose()
      await listenTo('https://radio.example.org/live.mp3')
      expect(audio().src).toBe('https://radio.example.org/live.mp3')
    })

    /** Lista porcji odmawia od razu, jak starszy nadawca albo tunel w pierwszych sekundach. */
    const refusePlaylist = (): void =>
      void play.mockImplementation(() => {
        if (!audio().src.includes('live.m3u8')) return Promise.resolve()
        audio().dispatchEvent(new Event('error'))
        return Promise.reject(unsupported())
      })

    it('starszy nadawca bez HLS: po kilku odmowach wraca do starego strumienia', async () => {
      vi.useFakeTimers()
      refusePlaylist()
      const liveMass = await listenTo(STREAM)
      await vi.advanceTimersByTimeAsync((HLS_REFUSALS - 1) * RECONNECT_DELAY_MS)
      expect(play).toHaveBeenCalledTimes(HLS_REFUSALS + 1)
      expect(audio().src).toBe(STREAM)
      audio().dispatchEvent(new Event('playing'))
      expect(liveMass.state).toBe('playing')
    })

    it('pojedyncza odmowa świeżego tunelu nie skazuje na strumień z dużym opóźnieniem', async () => {
      vi.useFakeTimers()
      play.mockImplementationOnce(() => Promise.reject(unsupported()))
      const liveMass = await listenTo(STREAM)
      expect(liveMass.state).toBe('reconnecting')
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
      expect(play).toHaveBeenCalledTimes(2)
      expect(audio().src).toMatch(PLAYLIST)
    })

    it('brak nowych porcji (koniec nadawania) łączy ponownie, choć przeglądarka nie zgłasza błędu', async () => {
      vi.useFakeTimers()
      const liveMass = await listenTo(STREAM)
      audio().dispatchEvent(new Event('playing'))
      audio().dispatchEvent(new Event('waiting'))
      // Chrome wysyła jeszcze jedno `timeupdate`, choć nie ma już czego grać.
      vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(2)
      audio().dispatchEvent(new Event('timeupdate'))
      await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS)
      expect(liveMass.state).toBe('reconnecting')
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
      expect(play).toHaveBeenCalledTimes(2)
    })

    it('krótkie doczytywanie nie zrywa połączenia', async () => {
      vi.useFakeTimers()
      const liveMass = await listenTo(STREAM)
      audio().dispatchEvent(new Event('playing'))
      audio().dispatchEvent(new Event('waiting'))
      await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS - 1)
      audio().dispatchEvent(new Event('playing'))
      await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS)
      expect(liveMass.state).toBe('playing')
    })

    it('zwykły strumień przez tunel może czekać dłużej na początek', async () => {
      vi.useFakeTimers()
      const liveMass = await listenTo(STREAM, '')
      audio().dispatchEvent(new Event('waiting'))
      // Pierwsze bajty przychodzą po 12-15 s (ADR-0144), a przeglądarka zgłasza `stalled` już po 3 s.
      await vi.advanceTimersByTimeAsync(3_000)
      audio().dispatchEvent(new Event('stalled'))
      await vi.advanceTimersByTimeAsync(13_000)
      expect(liveMass.state).toBe('connecting')
      expect(play).toHaveBeenCalledTimes(1)
    })

    it('ponowne łączenie zwykłego strumienia z tunelu czeka 20 s na pierwsze bajty', async () => {
      vi.useFakeTimers()
      const liveMass = await listenTo(STREAM, '')
      audio().dispatchEvent(new Event('playing'))
      expect(liveMass.awaitingStart).toBe(false)

      // Po pierwszym zagraniu tunel znów zrywa, a kolejna próba buforuje pierwsze bajty przez 15 s.
      play.mockImplementation(() => new Promise<void>(() => {}))
      audio().dispatchEvent(new Event('error'))
      expect(liveMass.state).toBe('reconnecting')
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
      expect(play).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(15_000)
      expect(liveMass.state).toBe('reconnecting')
      expect(play).toHaveBeenCalledTimes(2)

      audio().dispatchEvent(new Event('playing'))
      expect(liveMass.state).toBe('playing')
    })

    it('zawieszone ponowne łączenie zwykłego strumienia z tunelu ma limit 20 s i kończy się błędem', async () => {
      vi.useFakeTimers()
      const liveMass = await listenTo(STREAM, '')
      audio().dispatchEvent(new Event('playing'))
      play.mockImplementation(() => new Promise<void>(() => {}))

      audio().dispatchEvent(new Event('error'))
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
      // Przed upływem 20 s próba nadal trwa, następna rusza 5 s po niej.
      await vi.advanceTimersByTimeAsync(TUNNEL_STREAM_GRACE_MS + 5_000 - 1)
      expect(play).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(play).toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(RECONNECT_LIMIT_MS + 20_000)
      expect(liveMass.state).toBe('error')
    })

    it('podczas odtwarzania zwykłego strumienia z tunelu stalled nadal reaguje po 8 s', async () => {
      vi.useFakeTimers()
      const liveMass = await listenTo(STREAM, '')
      audio().dispatchEvent(new Event('playing'))
      expect(liveMass.state).toBe('playing')

      audio().dispatchEvent(new Event('stalled'))
      await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS - 1)
      expect(liveMass.state).toBe('playing')
      await vi.advanceTimersByTimeAsync(1)
      expect(liveMass.state).toBe('reconnecting')
    })

    it('zawieszone ponowne łączenie też ma limit czasu', async () => {
      vi.useFakeTimers()
      await listenTo(STREAM)
      audio().dispatchEvent(new Event('playing'))
      play.mockImplementation(() => new Promise(() => {}))
      audio().dispatchEvent(new Event('error'))
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
      expect(play).toHaveBeenCalledTimes(2)
      audio().dispatchEvent(new Event('waiting'))
      await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS + 5_000)
      expect(play).toHaveBeenCalledTimes(3)
      expect(audio().src).toMatch(PLAYLIST)
    })

    it('dźwięk, który ruszył tuż przed ponowną próbą, nie jest przerywany', async () => {
      vi.useFakeTimers()
      const liveMass = await listenTo(STREAM)
      audio().dispatchEvent(new Event('waiting'))
      await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS)
      expect(liveMass.state).toBe('reconnecting')
      audio().dispatchEvent(new Event('playing'))
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
      expect(play).toHaveBeenCalledTimes(1)
      expect(liveMass.state).toBe('playing')
    })

    it('start bez żadnego sygnału z przeglądarki też ma limit czasu', async () => {
      vi.useFakeTimers()
      play.mockImplementation(() => new Promise(() => {}))
      const liveMass = await listenTo(STREAM)
      await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS)
      expect(liveMass.state).toBe('reconnecting')
    })

    it('chwilowy błąd przy ponownym łączeniu nie wraca do starego strumienia', async () => {
      vi.useFakeTimers()
      const liveMass = await listenTo(STREAM)
      audio().dispatchEvent(new Event('playing'))
      audio().dispatchEvent(new Event('error'))
      play.mockImplementationOnce(() => Promise.reject(unsupported()))
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
      expect(play).toHaveBeenCalledTimes(2)
      expect(liveMass.state).toBe('reconnecting')
      await vi.advanceTimersByTimeAsync(5_000)
      expect(play).toHaveBeenCalledTimes(3)
      expect(audio().src).toMatch(PLAYLIST)
    })

    it('rozmowa telefoniczna w trakcie startu nie uruchamia starego strumienia', async () => {
      play.mockImplementationOnce(() => {
        audio().dispatchEvent(new Event('pause'))
        return Promise.reject(new DOMException('przerwane', 'AbortError'))
      })
      const liveMass = await listenTo(STREAM)
      expect(play).toHaveBeenCalledTimes(1)
      expect(liveMass.state).toBe('paused')
    })

    it('zatrzymanie w trakcie próby HLS nie uruchamia starego strumienia', async () => {
      let fail = (): void => {}
      play.mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(unsupported()))))
      const liveMass = await listenTo(STREAM)
      liveMass.stop()
      fail()
      await flushPromises()
      expect(play).toHaveBeenCalledTimes(1)
      expect(liveMass.state).toBe('idle')
    })

    describe('zimny tunel: pierwsza minuta transmisji bez odpowiedzi', () => {
      /** Tunel jeszcze nie odpowiada: przeglądarka czeka bez błędu i bez dźwięku. */
      const hang = (): void => void play.mockImplementation(() => new Promise(() => {}))
      /** Tunel jeszcze nie odpowiada: przeglądarka od razu zgłasza błąd (502, 530, brak nazwy). */
      const refuse = (): void =>
        void play.mockImplementation(() => {
          audio().dispatchEvent(new Event('error'))
          return Promise.reject(unsupported())
        })

      it.each([
        ['wisi', hang, 10],
        ['odmawia', refuse, 70],
      ])(
        'gdy tunel %s przez 90 s, próbuje spokojnie dalej i sam zaczyna grać',
        async (_, tunnel, maxPlays) => {
          vi.useFakeTimers()
          tunnel()
          const liveMass = await listenTo(STREAM)
          await vi.advanceTimersByTimeAsync(90_000)
          expect(liveMass.state).toBe('reconnecting')
          expect(liveMass.awaitingStart).toBe(true)
          expect(play.mock.calls.length).toBeLessThanOrEqual(maxPlays)

          play.mockReset().mockResolvedValue(undefined)
          await vi.advanceTimersByTimeAsync(STALLED_GRACE_MS + RECONNECT_DELAY_MS)
          expect(play).toHaveBeenCalled()
          expect(audio().src).toMatch(PLAYLIST)
          audio().dispatchEvent(new Event('playing'))
          expect(liveMass.state).toBe('playing')
          expect(liveMass.awaitingStart).toBe(false)
        },
      )

      it('adres, który nie odpowiada do końca limitu, kończy się błędem i ciszą', async () => {
        vi.useFakeTimers()
        refuse()
        const liveMass = await listenTo(STREAM)
        await vi.advanceTimersByTimeAsync(TUNNEL_START_LIMIT_MS + RECONNECT_DELAY_MS)
        expect(liveMass.state).toBe('error')
        play.mockClear()
        await vi.advanceTimersByTimeAsync(60_000)
        expect(play).not.toHaveBeenCalled()
      })

      it('Zatrzymaj w trakcie czekania kończy próby', async () => {
        vi.useFakeTimers()
        hang()
        const liveMass = await listenTo(STREAM)
        await vi.advanceTimersByTimeAsync(30_000)
        liveMass.stop()
        play.mockClear()
        await vi.advanceTimersByTimeAsync(60_000)
        expect(liveMass.state).toBe('idle')
        expect(liveMass.awaitingStart).toBe(false)
        expect(play).not.toHaveBeenCalled()
      })

      it('po pierwszym dźwięku koniec transmisji nadal kończy się błędem po limicie czasu', async () => {
        vi.useFakeTimers()
        const liveMass = await listenTo(STREAM)
        audio().dispatchEvent(new Event('playing'))
        refuse()
        audio().dispatchEvent(new Event('error'))
        await vi.advanceTimersByTimeAsync(RECONNECT_LIMIT_MS + 20_000)
        expect(liveMass.state).toBe('error')
      })

      it('blokada odtwarzania w przeglądarce to od razu błąd: pomoże tylko dotknięcie', async () => {
        play.mockRejectedValue(new DOMException('brak gestu', 'NotAllowedError'))
        const liveMass = await listenTo(STREAM)
        expect(liveMass.state).toBe('error')
        expect(liveMass.awaitingStart).toBe(false)
        expect(play).toHaveBeenCalledTimes(1)
        window.dispatchEvent(new Event('online'))
        await flushPromises()
        expect(play).toHaveBeenCalledTimes(1)
        expect(liveMass.state).toBe('error')
      })

      it('blokada odtwarzania bez HLS czyści timer stalled i nie ponawia na online', async () => {
        vi.useFakeTimers()
        vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
        play.mockRejectedValue(new DOMException('brak gestu', 'NotAllowedError'))
        const liveMass = await listenTo(STREAM)
        expect(liveMass.state).toBe('error')
        expect(liveMass.awaitingStart).toBe(false)
        expect(play).toHaveBeenCalledTimes(1)
        window.dispatchEvent(new Event('online'))
        await vi.advanceTimersByTimeAsync(30_000)
        expect(play).toHaveBeenCalledTimes(1)
        expect(liveMass.state).toBe('error')
      })

      it('częste zdarzenia online nie omijają limitu 3 min przy wiszącym tunelu', async () => {
        vi.useFakeTimers()
        hang()
        const liveMass = await listenTo(STREAM)
        for (let elapsed = 0; elapsed < TUNNEL_START_LIMIT_MS; elapsed += 4_000) {
          await vi.advanceTimersByTimeAsync(4_000)
          window.dispatchEvent(new Event('online'))
        }
        await vi.advanceTimersByTimeAsync(0)
        expect(liveMass.state).toBe('error')
        expect(liveMass.awaitingStart).toBe(false)
        play.mockClear()
        await vi.advanceTimersByTimeAsync(30_000)
        expect(play).not.toHaveBeenCalled()
      })

      it('powrót do karty po upływie limitu 3 min kończy czekanie błędem bez nowej próby', async () => {
        vi.useFakeTimers()
        hang()
        const liveMass = await listenTo(STREAM)
        await vi.advanceTimersByTimeAsync(8_000 + RECONNECT_DELAY_MS)
        expect(liveMass.state).toBe('reconnecting')
        play.mockClear()
        vi.setSystemTime(Date.now() + TUNNEL_START_LIMIT_MS + 1_000)
        setHidden(false)
        document.dispatchEvent(new Event('visibilitychange'))
        await vi.advanceTimersByTimeAsync(0)
        expect(liveMass.state).toBe('error')
        expect(liveMass.awaitingStart).toBe(false)
        expect(play).not.toHaveBeenCalled()
      })

      it('po upływie limitu 3 min zdarzenie online nie wznawia prób', async () => {
        vi.useFakeTimers()
        refuse()
        const liveMass = await listenTo(STREAM)
        await vi.advanceTimersByTimeAsync(TUNNEL_START_LIMIT_MS + RECONNECT_DELAY_MS)
        expect(liveMass.state).toBe('error')
        expect(liveMass.awaitingStart).toBe(false)
        play.mockClear()
        window.dispatchEvent(new Event('online'))
        await vi.advanceTimersByTimeAsync(60_000)
        expect(play).not.toHaveBeenCalled()
        expect(liveMass.state).toBe('error')
      })

      it('zdarzenie online podczas czekania na start nie wydłuża limitu 3 min', async () => {
        vi.useFakeTimers()
        refuse()
        const liveMass = await listenTo(STREAM)
        await vi.advanceTimersByTimeAsync(150_000)
        window.dispatchEvent(new Event('online'))
        await vi.advanceTimersByTimeAsync(60_000)
        expect(liveMass.state).toBe('error')
        expect(liveMass.awaitingStart).toBe(false)
      })

      it('bez HLS zawieszona ponowna próba też kończy się błędem po 3 min', async () => {
        vi.useFakeTimers()
        vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('')
        hang()
        const liveMass = await listenTo(STREAM)
        await vi.advanceTimersByTimeAsync(TUNNEL_START_LIMIT_MS + 60_000)
        expect(liveMass.state).toBe('error')
        expect(liveMass.awaitingStart).toBe(false)
      })

      it('zmiana adresu po pauzie czyści awaitingStart dla obcego adresu', async () => {
        vi.useFakeTimers()
        hang()
        const liveMass = await listenTo(STREAM)
        expect(liveMass.awaitingStart).toBe(true)
        liveMass.pause()
        expect(liveMass.state).toBe('paused')
        liveMass.setAddress('https://radio.example.org/live.mp3')
        expect(liveMass.awaitingStart).toBe(false)
      })

      it('obcy adres, którego nie da się zagrać, to od razu błąd', async () => {
        play.mockRejectedValue(unsupported())
        const liveMass = await listenTo('https://radio.example.org/live.mp3')
        expect(liveMass.state).toBe('error')
      })
    })
  })

  describe('adaptacyjne doganianie transmisji (#866)', () => {
    const setBuffer = (el: HTMLAudioElement, currentTime: number, end: number, start = 0): void => {
      Object.defineProperty(el, 'currentTime', { value: currentTime, configurable: true })
      Object.defineProperty(el, 'buffered', {
        value: {
          length: end > start ? 1 : 0,
          start: () => start,
          end: () => end,
        },
        configurable: true,
      })
    }

    it('po starcie przyspiesza do 1.08 przez 18 s z preservesPitch i wraca do 1.0', async () => {
      vi.useFakeTimers()
      const liveMass = createStore()
      liveMass.listen()
      await vi.advanceTimersByTimeAsync(0)
      const el = audio()
      setBuffer(el, 0, 2.3)
      el.dispatchEvent(new Event('playing'))
      expect(el.playbackRate).toBe(CATCHUP_RATE)
      expect(el.playbackRate).toBeLessThanOrEqual(1.1)
      expect(el.preservesPitch).toBe(true)

      await vi.advanceTimersByTimeAsync(CATCHUP_DURATION_MS - 1)
      expect(el.playbackRate).toBe(CATCHUP_RATE)

      await vi.advanceTimersByTimeAsync(1)
      expect(el.playbackRate).toBe(1)
    })

    it('spadek bufferedAhead poniżej 0.9 s nie przerywa w rozgrzewce, a po 2 s kończy przyspieszanie', async () => {
      vi.useFakeTimers()
      const liveMass = createStore()
      liveMass.listen()
      await vi.advanceTimersByTimeAsync(0)
      const el = audio()
      setBuffer(el, 0, 0.5)
      el.dispatchEvent(new Event('playing'))
      expect(el.playbackRate).toBe(CATCHUP_RATE)

      // W oknie rozgrzewki dekodera chwilowy niski zapas nie zatrzymuje doganiania.
      await vi.advanceTimersByTimeAsync(CATCHUP_WARMUP_MS - 1)
      el.dispatchEvent(new Event('timeupdate'))
      expect(el.playbackRate).toBe(CATCHUP_RATE)

      // Po rozgrzewce spadek poniżej 0.9 s natychmiast kończy doganianie.
      await vi.advanceTimersByTimeAsync(1)
      setBuffer(el, 1.5, 2.3)
      expect(2.3 - 1.5).toBeLessThan(CATCHUP_MIN_BUFFER_S)
      el.dispatchEvent(new Event('timeupdate'))
      expect(el.playbackRate).toBe(1)

      // Ponowne `playing` w tym samym połączeniu nie restartuje przyspieszania.
      setBuffer(el, 1.5, 3.8)
      el.dispatchEvent(new Event('playing'))
      expect(el.playbackRate).toBe(1)
    })

    it('zacięcia skracają czas przyspieszania po reconnect (18 s → 9 s → wyłączone), waiting+stalled to jedno zacięcie, a stop resetuje', async () => {
      vi.useFakeTimers()
      const liveMass = createStore()
      liveMass.listen()
      await vi.advanceTimersByTimeAsync(0)
      const el = audio()
      setBuffer(el, 0, 2.3)
      el.dispatchEvent(new Event('playing'))
      expect(el.playbackRate).toBe(CATCHUP_RATE)

      // Pierwsze zacięcie (waiting + stalled w tym samym połączeniu) liczy się raz.
      el.dispatchEvent(new Event('waiting'))
      el.dispatchEvent(new Event('stalled'))
      expect(el.playbackRate).toBe(1)

      // Po pierwszym reconnect przyspieszanie trwa już tylko połowę (9 s).
      el.dispatchEvent(new Event('error'))
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
      el.dispatchEvent(new Event('playing'))
      expect(el.playbackRate).toBe(CATCHUP_RATE)
      await vi.advanceTimersByTimeAsync(CATCHUP_DURATION_MS / 2 - 1)
      expect(el.playbackRate).toBe(CATCHUP_RATE)
      await vi.advanceTimersByTimeAsync(1)
      expect(el.playbackRate).toBe(1)

      // Drugie zacięcie wyłącza przyspieszanie dla kolejnych reconnectów.
      el.dispatchEvent(new Event('stalled'))
      el.dispatchEvent(new Event('error'))
      await vi.advanceTimersByTimeAsync(RECONNECT_DELAY_MS)
      el.dispatchEvent(new Event('playing'))
      expect(el.playbackRate).toBe(1)

      // stop() + listen() resetuje licznik zacięć do pełnych 18 s.
      liveMass.stop()
      liveMass.listen()
      await vi.advanceTimersByTimeAsync(0)
      setBuffer(el, 0, 2.3)
      el.dispatchEvent(new Event('playing'))
      expect(el.playbackRate).toBe(CATCHUP_RATE)
      await vi.advanceTimersByTimeAsync(CATCHUP_DURATION_MS / 2)
      expect(el.playbackRate).toBe(CATCHUP_RATE)
      await vi.advanceTimersByTimeAsync(CATCHUP_DURATION_MS / 2)
      expect(el.playbackRate).toBe(1)
    })

    it('pause() i stop() przywracają playbackRate = 1 i czyszczą timer', async () => {
      vi.useFakeTimers()
      const liveMass = createStore()
      liveMass.listen()
      await vi.advanceTimersByTimeAsync(0)
      const el = audio()
      setBuffer(el, 0, 2.3)
      el.dispatchEvent(new Event('playing'))
      expect(el.playbackRate).toBe(CATCHUP_RATE)

      liveMass.pause()
      expect(el.playbackRate).toBe(1)

      liveMass.listen()
      await vi.advanceTimersByTimeAsync(0)
      setBuffer(el, 0, 2.3)
      el.dispatchEvent(new Event('playing'))
      expect(el.playbackRate).toBe(CATCHUP_RATE)

      liveMass.stop()
      expect(el.playbackRate).toBe(1)
    })

    it('dla HLS nie zmienia playbackRate', async () => {
      vi.useFakeTimers()
      vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe')
      const liveMass = createStore()
      liveMass.pair({ source: 'address', address: 'https://tunel.example.org/s/tok/stream.mp3' })
      liveMass.listen()
      await flushPromises()
      const el = audio()
      setBuffer(el, 0, 8)
      el.dispatchEvent(new Event('playing'))
      expect(el.playbackRate).toBe(1)
    })
  })
})
