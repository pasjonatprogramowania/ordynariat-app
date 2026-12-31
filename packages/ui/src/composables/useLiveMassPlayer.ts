/**
 * Trwały odtwarzacz transmisji mszy (#617, ADR-0112), wspólny dla aplikacji
 * pielgrzyma i panelu organizatora: element `<audio>` żyje poza cyklem życia
 * widoku, więc zmiana zakładki ani zgaszony ekran nie przerywają dźwięku.
 * Fabryka nie zna Pinii ani aplikacji - źródło statusu i biletu podaje adapter.
 * Obsługuje Media Session API, ponowne łączenie po zerwaniu i opcjonalny Wake Lock.
 */
import { computed, ref, type UnwrapRef } from 'vue'
import type { LiveMassPairing } from './liveMassPairing'
import { needsMediaSource, openMp3Stream, type Mp3Stream } from './mp3MediaSource'

export type LiveMassMode = 'voice' | 'machine'
export type LiveMassPlayerState = 'idle' | 'connecting' | 'playing' | 'paused' | 'reconnecting' | 'error'
export type LiveMassSource = 'server' | 'address'

export interface LiveMassStatus {
  live: boolean
  mode: LiveMassMode
}

/** Bilet słuchacza: krótkotrwały adres strumienia Icecast. */
export interface LiveMassTicket {
  ticket: string
  streamUrl: string
  expiresAt: string
}

/** Strukturalny odpowiednik `Result<T>` z api-client - pakiet ui nie zależy od niego. */
export type LiveMassResult<T> = { ok: true; data: T } | { ok: false }

/** Zależności aplikacji: status transmisji, bilet i bazowy adres API. */
export interface LiveMassAdapter {
  getStatus: () => Promise<LiveMassResult<LiveMassStatus>>
  getTicket: () => Promise<LiveMassResult<LiveMassTicket>>
  getBaseUrl: () => string
}

const STATUS_POLL_MS = 10_000
export const RECONNECT_DELAY_MS = 3_000
/** Kolejne odstępy między próbami; ostatni powtarza się do końca przerwy. */
const RECONNECT_STEPS_MS = [RECONNECT_DELAY_MS, 5_000, 10_000, 15_000]
/** Losowa zmiana odstępu ±30%, żeby po przerwie słuchacze nie łączyli się w tej samej chwili. */
const RECONNECT_JITTER = 0.3
/** Dłużej niż ok. 2 min prób nadajnika; potem brak transmisji oznacza jej koniec (#958). */
export const RECONNECT_LIMIT_MS = 180_000
/** Potem dźwięk nie wraca sam: to może być już następna msza. */
const RESUME_LIMIT_MS = 30 * 60_000
export const STALLED_GRACE_MS = 8_000
/** Świeży tunel odpowiada dopiero po ok. minucie; trzykrotny zapas, potem to już nieaktualny adres. */
export const TUNNEL_START_LIMIT_MS = 180_000
/** Pierwsze bajty długiego strumienia przychodzą przez tunel po 12-15 s (ADR-0144). */
export const TUNNEL_STREAM_GRACE_MS = 20_000
/** Świeży tunel przez chwilę odmawia co drugiej prośbie; dopiero tyle odmów to starszy nadawca bez HLS. */
export const HLS_REFUSALS = 3
export const ADDRESS_KEY = 'ordynariat.liveMass.address'
export const CATCHUP_RATE = 1.08
export const CATCHUP_DURATION_MS = 18_000
export const CATCHUP_WARMUP_MS = 2_000
export const CATCHUP_MIN_BUFFER_S = 0.9
export const CATCHUP_MAX_STUTTERS = 2

/**
 * Minimalny 46-bajtowy plik WAV (RIFF/WAVE 8kHz 8-bit mono PCM, 2 próbki ciszy 0x80).
 * Zgodny z CSP (media-src 'self' blob:) — odblokowuje audio na iOS Safari synchronicznie w geście użytkownika.
 */
const SILENT_WAV_BYTES = new Uint8Array([
  0x52,
  0x49,
  0x46,
  0x46, // "RIFF"
  0x26,
  0x00,
  0x00,
  0x00, // chunk size (38)
  0x57,
  0x41,
  0x56,
  0x45, // "WAVE"
  0x66,
  0x6d,
  0x74,
  0x20, // "fmt "
  0x10,
  0x00,
  0x00,
  0x00, // subchunk1 size (16)
  0x01,
  0x00, // audio format (1 = PCM)
  0x01,
  0x00, // num channels (1)
  0x40,
  0x1f,
  0x00,
  0x00, // sample rate (8000)
  0x40,
  0x1f,
  0x00,
  0x00, // byte rate (8000 * 1 * 1 = 8000)
  0x01,
  0x00, // block align (1)
  0x08,
  0x00, // bits per sample (8)
  0x64,
  0x61,
  0x74,
  0x61, // "data"
  0x02,
  0x00,
  0x00,
  0x00, // subchunk2 size (2)
  0x80,
  0x80, // 2 bajty ciszy (PCM 8-bit unsigned midpoint)
])

/** Koniec adresu strumienia z aplikacji nadawcy (tryb Tunel). */
const TUNNEL_STREAM = /\/s\/[^/]+\/stream\.mp3$/

/** `readyState`, od którego jest co grać dalej (stała `HTMLMediaElement`, brak jej w happy-dom). */
const HAVE_FUTURE_DATA = 3

/** Przeglądarka czeka na gest użytkownika, więc kolejne próby nic nie dadzą. */
const isBlocked = (error: unknown): boolean =>
  error instanceof DOMException && error.name === 'NotAllowedError'

/** Zachowanie wysokości dźwięku przy przyspieszeniu, także w starszych przeglądarkach. */
function enablePreservesPitch(el: HTMLAudioElement): void {
  el.preservesPitch = true
  if ('mozPreservesPitch' in el) el.mozPreservesPitch = true
  if ('webkitPreservesPitch' in el) el.webkitPreservesPitch = true
}

/** Zapas zbuforowanego strumienia przed bieżącą pozycją odtwarzania. */
function bufferedAheadSeconds(el: HTMLAudioElement): number | null {
  const ranges = el.buffered
  const now = el.currentTime
  if (!ranges || ranges.length === 0) return null
  for (let i = 0; i < ranges.length; i++) {
    if (ranges.start(i) <= now + 0.1 && ranges.end(i) >= now) {
      return Math.max(0, ranges.end(i) - now)
    }
  }
  const lastEnd = ranges.end(ranges.length - 1)
  return lastEnd > now ? lastEnd - now : 0
}

type PlaybackState = 'playing' | 'paused' | 'none'

/** `random` wstrzykują testy: losuje odstępy między próbami. */
export const createLiveMassPlayer = (adapter: LiveMassAdapter, random: () => number = Math.random) => {
  const state = ref<LiveMassPlayerState>('idle')
  const source = ref<LiveMassSource>('server')
  const address = ref(localStorage.getItem(ADDRESS_KEY) ?? '')
  const addressError = ref(false)
  const volume = ref(100)
  const live = ref(false)
  const mode = ref<LiveMassMode>('machine')
  const keepAwake = ref(false)
  /**
   * Adres z tunelu jeszcze ani razu nie zagrał. Strona nie zna stanu tej transmisji (status
   * dotyczy Icecasta, CSP blokuje `fetch` do tunelu), więc do limitu czasu zakłada zimny start.
   */
  const awaitingStart = ref(false)

  const wakeLockSupported = computed(() => typeof navigator !== 'undefined' && 'wakeLock' in navigator)
  const listening = computed(
    () => state.value === 'connecting' || state.value === 'playing' || state.value === 'reconnecting',
  )
  /** Stany, które mają sens pokazywać w mini-pasku poza widokiem /msza. */
  const activeInBackground = computed(
    () =>
      state.value === 'connecting' ||
      state.value === 'playing' ||
      state.value === 'reconnecting' ||
      state.value === 'paused',
  )

  let audioEl: HTMLAudioElement | null = null
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let stalledTimer: ReturnType<typeof setTimeout> | null = null
  let silenceTimer: ReturnType<typeof setTimeout> | null = null
  let reconnects = 0
  /** Do tej chwili trwają próby: start tunelu albo przerwa w transmisji. */
  let retryDeadline = 0
  /** Ostatni status w trakcie prób mówił, że transmisji nie ma. */
  let offAir = false
  /** Próby ustały same, bez „Zatrzymaj”: powrót transmisji wznawia dźwięk. */
  let resumableUntil = 0
  const resumable = () => Date.now() < resumableUntil
  /** Każde Słuchaj/Zatrzymaj unieważnia lotne żądanie biletu. */
  let attempt = 0
  /** Użytkownik chce słuchać - odróżnia pauzę systemową od świadomego stopu. */
  let shouldPlay = false
  let stopping = false
  /** Dźwięk grał od ostatniego „Słuchaj”, więc późniejsza odmowa grania to rozmowa, a nie brak gestu. */
  let played = false
  /** Początek odmów grania po dźwięku; 0, gdy ich nie ma. */
  let blockedSince = 0
  /** `resumableUntil` sprzed ostatniego wznowienia: odmowa w trakcie rozmowy go nie zużywa. */
  let resumedUntil = 0
  let unlocking = false
  /** `trying`: błąd odtwarzacza oznacza przejście na zwykły strumień, a nie zerwanie. */
  let hlsState: 'off' | 'trying' | 'on' = 'off'
  /** Porcje HLS już grały w tym słuchaniu, więc nieudana próba to tylko słaby zasięg. */
  let hlsWorked = false
  let hlsRefusals = 0
  /** Strumień podawany przez stronę w Chromium od 161 (ADR-0159). */
  let mp3Stream: Mp3Stream | null = null
  const closeMp3Stream = () => {
    mp3Stream?.close()
    mp3Stream = null
  }
  const isClosedMp3Stream = () => !mp3Stream && Boolean(audioEl?.src.startsWith('blob:'))
  /** Losowy numer, po którym aplikacja nadawcy liczy słuchaczy HLS. */
  const listenerId = Math.random().toString(36).slice(2)
  let audioUnlocked = false
  let silentBlobUrl: string | null = null
  let wakeLockSentinel: WakeLockSentinel | null = null
  /** Panel mszy poprosił o polling — ukrycie karty tylko wstrzymuje timer. */
  let pollingRequested = false
  let catchupTimer: ReturnType<typeof setTimeout> | null = null
  let catchupStutters = 0
  let catchupDoneForConnection = false
  let catchupStartedAt = 0
  let stutteredInConnection = false

  // Bez detekcji ciszy przez Web Audio API: strumień z tunelu jest cross-origin bez CORS (CSP connect-src 'self'), więc createMediaElementSource wyciszyłoby dźwięk.
  // Dla progresywnego MP3 Chromium raportuje w `buffered` tylko ~2,3 s zdekodowanego zapasu, więc używamy czasowego przyspieszenia z gardem minimalnego bufora po krótkiej rozgrzewce dekodera.
  function stopCatchupTimer(): void {
    if (catchupTimer) clearTimeout(catchupTimer)
    catchupTimer = null
  }

  function resetPlaybackRate(): void {
    if (!audioEl) return
    enablePreservesPitch(audioEl)
    audioEl.playbackRate = 1
  }

  function finishCatchup(): void {
    stopCatchupTimer()
    catchupDoneForConnection = true
    resetPlaybackRate()
  }

  function startCatchup(): void {
    if (
      !audioEl ||
      unlocking ||
      state.value !== 'playing' ||
      hlsState !== 'off' ||
      catchupDoneForConnection ||
      catchupStutters >= CATCHUP_MAX_STUTTERS
    ) {
      return
    }
    const durationMs = Math.floor(CATCHUP_DURATION_MS / (1 << catchupStutters))
    catchupStartedAt = Date.now()
    enablePreservesPitch(audioEl)
    audioEl.playbackRate = CATCHUP_RATE
    stopCatchupTimer()
    catchupTimer = setTimeout(() => {
      finishCatchup()
    }, durationMs)
  }

  function onPlaybackStutter(): void {
    if (state.value !== 'playing' || unlocking || hlsState !== 'off') return
    if (!stutteredInConnection) {
      stutteredInConnection = true
      catchupStutters = Math.min(CATCHUP_MAX_STUTTERS, catchupStutters + 1)
    }
    finishCatchup()
  }

  function setPlaybackState(value: PlaybackState): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    try {
      navigator.mediaSession.playbackState = value
    } catch {
      /* starsze przeglądarki bez Media Session */
    }
  }

  /** Przyciski odtwarzacza na ekranie blokady (Android, iOS). */
  function setupMediaSession(): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    try {
      if (typeof MediaMetadata !== 'undefined') {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: 'Msza na żywo',
          artist: 'Ordynariat Polowy WP',
          artwork: [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          ],
        })
      }
      navigator.mediaSession.setActionHandler('play', () => listen())
      navigator.mediaSession.setActionHandler('pause', () => pause())
      navigator.mediaSession.setActionHandler('stop', () => stop())
    } catch {
      // Starsze przeglądarki - odtwarzanie działa bez przycisków na ekranie blokady.
    }
  }

  function clearStalledTimer(): void {
    if (stalledTimer) clearTimeout(stalledTimer)
    stalledTimer = null
    if (silenceTimer) clearTimeout(silenceTimer)
    silenceTimer = null
  }

  /**
   * Zwykły strumień może ucichnąć bez zdarzenia: Firefox zgłasza `stalled` raz, jeszcze
   * w trakcie zapasu, a WebKit tylko `waiting`. Bez tego strona pokazywałaby, że gra.
   */
  function watchSilence(): void {
    const position = audioEl?.currentTime ?? 0
    silenceTimer = setTimeout(() => {
      silenceTimer = null
      // Końcówka zapasu dogrywa już bez zdarzenia, więc drobny ruch to jeszcze nie dźwięk.
      if (Math.abs((audioEl?.currentTime ?? 0) - position) > 1) watchSilence()
      else onDropped(new Event('stalled'))
    }, STALLED_GRACE_MS)
  }

  /** Kończy czekanie na start tunelu albo blokadę odtwarzania: bez dalszych prób i bez zasobów. */
  function stopWithError(): void {
    shouldPlay = false
    played = false
    awaitingStart.value = false
    clearReconnect()
    clearStalledTimer()
    state.value = 'error'
    teardownAudio()
  }

  function getSilentBlobUrl(): string | null {
    if (silentBlobUrl) return silentBlobUrl
    if (
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function' ||
      typeof Blob === 'undefined'
    ) {
      return null
    }
    try {
      silentBlobUrl = URL.createObjectURL(new Blob([SILENT_WAV_BYTES], { type: 'audio/wav' }))
    } catch {
      silentBlobUrl = null
    }
    return silentBlobUrl
  }

  function unlockAudioForGesture(el: HTMLAudioElement): void {
    const blobUrl = getSilentBlobUrl()
    if (!blobUrl) return
    unlocking = true
    audioUnlocked = true
    el.muted = true
    el.src = blobUrl
    try {
      void Promise.resolve(el.play())
        .then(() => {
          if (unlocking && audioEl === el) {
            el.pause()
          }
        })
        .catch(() => {
          if (unlocking && audioEl === el) {
            audioUnlocked = false
            unlocking = false
            el.muted = false
          }
        })
    } catch {
      if (unlocking && audioEl === el) {
        audioUnlocked = false
        unlocking = false
        el.muted = false
      }
    }
  }

  function onPlaying(): void {
    // Zapas zamkniętego strumienia to nie jest jeszcze nowe połączenie. Tak samo spóźnione
    // zdarzenie starego źródła, które WebKit oddaje już po zmianie adresu.
    if (unlocking || isClosedMp3Stream() || audioEl?.readyState === 0) return
    clearStalledTimer()
    clearReconnect()
    reconnects = 0
    awaitingStart.value = false
    played = true
    blockedSince = 0
    if (hlsState !== 'off') {
      hlsState = 'on'
      hlsWorked = true
    }
    state.value = 'playing'
    setPlaybackState('playing')
    startCatchup()
  }

  /** Po pauzie systemu przeglądarka wznawia element sama, ale długi strumień gra wtedy stary zapas albo nic. */
  function onPlay(): void {
    if (!shouldPlay || unlocking || state.value !== 'paused') return
    if (hlsState === 'off') {
      resume(RECONNECT_LIMIT_MS)
      return
    }
    // HLS sam wraca do bieżących porcji; gdy zerwał się w trakcie rozmowy, po chwili łączymy od nowa.
    reconnects = 0
    retryDeadline = Date.now() + RECONNECT_LIMIT_MS
    state.value = 'reconnecting'
    onStalled()
  }

  /** Zewnętrzna pauza: połączenie telefoniczne, odłączenie słuchawek, system. */
  function onPause(): void {
    if (unlocking) return
    stopCatchupTimer()
    resetPlaybackRate()
    // W trakcie ponawiania i tak nic nie gra: rozmowa nie może przerwać prób.
    if (shouldPlay && state.value === 'reconnecting') return
    clearStalledTimer()
    if (!shouldPlay || stopping || audioEl?.ended || audioEl?.error) return
    closeMp3Stream()
    state.value = 'paused'
    setPlaybackState('paused')
  }

  function onStalled(): void {
    if (!shouldPlay || unlocking) return
    onPlaybackStutter()
    // Ponowna próba (HLS i zwykły strumień) też może zawisnąć bez błędu przeglądarki.
    const retrying = state.value === 'reconnecting' && reconnectTimer === null
    if (state.value !== 'playing' && state.value !== 'connecting' && !retrying) return
    if (stalledTimer !== null) return
    clearStalledTimer()
    const isTunnelStream = source.value === 'address' && TUNNEL_STREAM.test(address.value.trim())
    const slowStream =
      hlsState === 'off' &&
      (awaitingStart.value ||
        (isTunnelStream && (state.value === 'reconnecting' || state.value === 'connecting')))
    stalledTimer = setTimeout(
      () => {
        stalledTimer = null
        onDropped(new Event('stalled'))
      },
      slowStream ? TUNNEL_STREAM_GRACE_MS : STALLED_GRACE_MS,
    )
  }

  /** Przy HLS i MediaSource brak nowych danych to nie błąd: przeglądarka tylko czeka. */
  function onWaiting(): void {
    onPlaybackStutter()
    if (hlsState !== 'off' || mp3Stream) onStalled()
  }

  /** Czas idzie dalej; bez danych na zapas to tylko ostatni sygnał przed ciszą. */
  function onTimeUpdate(): void {
    const starved = (audioEl?.readyState ?? 0) < HAVE_FUTURE_DATA
    const plainStream = hlsState === 'off' && !mp3Stream
    if (plainStream || !starved) clearStalledTimer()
    if (plainStream && shouldPlay && state.value === 'playing') watchSilence()
    if (catchupTimer !== null && audioEl && Date.now() - catchupStartedAt >= CATCHUP_WARMUP_MS) {
      const ahead = bufferedAheadSeconds(audioEl)
      if (ahead !== null && ahead < CATCHUP_MIN_BUFFER_S) finishCatchup()
    }
  }

  /** Zerwany strumień (słaby zasięg, koniec transmisji): nowy bilet po chwili, z limitem prób. */
  function onDropped(ev?: Event): void {
    if (!shouldPlay || unlocking || stopping) return
    stopCatchupTimer()
    resetPlaybackRate()
    if (hlsState === 'trying' && ev?.type === 'error') return
    clearStalledTimer()
    // Chromium potrafi wyemitować `pause` tuż przed `ended`/`error` przy zerwaniu
    // źródła Icecasta — taki spadek musi nadal uruchamiać ponowne łączenie.
    const streamInterrupted =
      ev?.type === 'ended' ||
      ev?.type === 'error' ||
      ev?.type === 'stalled' ||
      Boolean(audioEl?.ended || audioEl?.error)
    const canReconnect =
      state.value === 'playing' ||
      state.value === 'connecting' ||
      state.value === 'reconnecting' ||
      (state.value === 'paused' && streamInterrupted)
    if (!canReconnect) return
    // Zerwanie dźwięku, który już grał, otwiera nowy limit czasu.
    if (state.value === 'playing' || state.value === 'paused') {
      retryDeadline = Date.now() + RECONNECT_LIMIT_MS
      offAir = false
    }
    if (Date.now() >= retryDeadline) {
      resumableUntil = awaitingStart.value ? 0 : retryDeadline + RESUME_LIMIT_MS
      stopWithError()
      // Potwierdzony koniec transmisji to nie błąd: strona pokazuje „Brak transmisji”.
      if (offAir) state.value = 'idle'
      return
    }
    const step = awaitingStart.value ? 0 : Math.min(reconnects, RECONNECT_STEPS_MS.length - 1)
    reconnects++
    state.value = 'reconnecting'
    clearReconnect()
    reconnectTimer = setTimeout(
      () => {
        reconnectTimer = null
        void connect()
      },
      Math.round(RECONNECT_STEPS_MS[step]! * (1 + RECONNECT_JITTER * (2 * random() - 1))),
    )
  }

  /** Odmowa grania: bez gestu to koniec, a po dźwięku, który grał, to rozmowa i próbujemy dalej. */
  function onBlocked(): void {
    blockedSince ||= Date.now()
    if (!played || Date.now() - blockedSince >= RESUME_LIMIT_MS) {
      stopWithError()
      // Przy serwerze wznawia odpytywany status, więc kolejna próba po odmowie szłaby bez końca.
      if (source.value === 'address') resumableUntil = resumedUntil
      return
    }
    state.value = 'reconnecting'
    onDropped()
  }

  /** Wznawia słuchanie po próbach, które ustały same; `limitMs` = 0 to jedna próba. */
  function resume(limitMs: number): void {
    clearReconnect()
    resumedUntil = resumableUntil
    resumableUntil = 0
    shouldPlay = true
    reconnects = 0
    offAir = false
    retryDeadline = Date.now() + limitMs
    state.value = 'reconnecting'
    void connect()
  }

  /** Jeden ukryty element audio na całą aplikację - tworzony przy pierwszym użyciu. */
  function ensureAudio(): HTMLAudioElement {
    if (audioEl) return audioEl
    const el = document.createElement('audio')
    el.preload = 'none'
    el.setAttribute('playsinline', '')
    el.setAttribute('webkit-playsinline', '')
    el.setAttribute('data-testid', 'live-mass-audio')
    el.setAttribute('aria-hidden', 'true')
    el.style.display = 'none'
    enablePreservesPitch(el)
    el.playbackRate = 1
    el.addEventListener('play', onPlay)
    el.addEventListener('playing', onPlaying)
    el.addEventListener('pause', onPause)
    el.addEventListener('error', onDropped)
    el.addEventListener('ended', onDropped)
    el.addEventListener('stalled', onStalled)
    el.addEventListener('waiting', onWaiting)
    el.addEventListener('timeupdate', onTimeUpdate)
    el.addEventListener('canplay', clearStalledTimer)
    document.body.appendChild(el)
    audioEl = el
    setupMediaSession()
    return el
  }

  function clearReconnect(): void {
    if (reconnectTimer) clearTimeout(reconnectTimer)
    reconnectTimer = null
  }

  function normalizedAddress(): string | null {
    const value = address.value.trim()
    return value.startsWith('https://') && value.length > 'https://'.length ? value : null
  }

  /**
   * Lista krótkich porcji HLS zamiast długiego strumienia: tunel Cloudflare
   * wstrzymuje początek długiej odpowiedzi o kilkanaście sekund (ADR-0144).
   * `null`, gdy przeglądarka nie zna HLS albo adres nie pochodzi od nadawcy.
   */
  function hlsAddress(el: HTMLAudioElement, stream: string): string | null {
    if (!TUNNEL_STREAM.test(stream) || !el.canPlayType('application/vnd.apple.mpegurl')) return null
    return stream.replace(/stream\.mp3$/, `live.m3u8?s=${listenerId}`)
  }

  async function connect(): Promise<void> {
    const current = ++attempt
    hlsState = 'off'
    closeMp3Stream()
    const el = ensureAudio()
    stopCatchupTimer()
    catchupDoneForConnection = false
    stutteredInConnection = false
    resetPlaybackRate()
    let url: string
    if (source.value === 'address') {
      const value = normalizedAddress()
      if (!value) {
        addressError.value = true
        state.value = 'error'
        return
      }
      url = value
    } else {
      const [res, onAir] = await Promise.all([
        adapter.getTicket(),
        state.value === 'reconnecting' ? refreshStatus() : null,
      ])
      if (current !== attempt || !shouldPlay) return
      offAir = onAir === false
      if (onAir && res.ok) retryDeadline = Date.now() + RECONNECT_LIMIT_MS
      if (!res.ok) {
        unlocking = false
        if (el.muted) el.muted = false
        if (silentBlobUrl && el.src === silentBlobUrl) {
          stopping = true
          el.removeAttribute('src')
          el.pause()
          stopping = false
        }
        if (state.value === 'connecting') {
          state.value = 'error'
          return
        }
        // Rozmowa mogła w tym czasie zmienić stan: resztka starego dźwięku to jeszcze nie msza.
        state.value = 'reconnecting'
        onDropped()
        return
      }
      url = new URL(res.data.streamUrl, adapter.getBaseUrl()).href
    }
    // Stary zapas mógł w czasie czekania na bilet zgłosić `playing`.
    if (state.value === 'playing') state.value = 'reconnecting'
    unlocking = false
    el.muted = false
    el.volume = volume.value / 100
    const hls = source.value === 'address' ? hlsAddress(el, url) : null
    if (hls) {
      hlsState = 'trying'
      el.src = hls
      onStalled()
      try {
        await el.play()
        if (current === attempt) hlsState = 'on'
        return
      } catch (error) {
        // Zaplanowana już kolejna próba: nic więcej nie uruchamiamy.
        if (current !== attempt || reconnectTimer !== null) return
        if (isBlocked(error)) {
          hlsState = 'off'
          onBlocked()
          return
        }
        // Pauza systemu (rozmowa): element wznowi sam system.
        if (state.value === 'paused') return
        hlsState = 'off'
        clearStalledTimer()
        if (hlsWorked || ++hlsRefusals < HLS_REFUSALS) {
          onDropped()
          return
        }
        // Starszy nadawca nie ma tej listy albo telefon jej nie gra: zostaje zwykły strumień.
      }
    }
    if (source.value === 'server' && needsMediaSource(navigator.userAgent)) mp3Stream = openMp3Stream(el, url)
    el.src = mp3Stream?.src ?? url
    if (awaitingStart.value || state.value === 'reconnecting') onStalled()
    try {
      await el.play()
    } catch (error) {
      if (current !== attempt || reconnectTimer !== null) return
      if (isBlocked(error)) {
        onBlocked()
        return
      }
      if (state.value === 'paused') return
      const retry = state.value === 'reconnecting' || awaitingStart.value
      if (retry && shouldPlay) onDropped()
      else {
        clearStalledTimer()
        state.value = 'error'
      }
    }
  }

  function listen(): void {
    clearReconnect()
    clearStalledTimer()
    reconnects = 0
    resumableUntil = 0
    offAir = false
    played = false
    blockedSince = 0
    resumedUntil = 0
    retryDeadline = Date.now() + RECONNECT_LIMIT_MS
    hlsWorked = false
    hlsRefusals = 0
    const el = ensureAudio()
    if (source.value === 'address') {
      const value = normalizedAddress()
      if (!value) {
        addressError.value = true
        state.value = 'error'
        return
      }
      addressError.value = false
      localStorage.setItem(ADDRESS_KEY, value)
      // Wznowienie po pauzie to nie początek transmisji.
      if (state.value !== 'paused') awaitingStart.value = TUNNEL_STREAM.test(value)
      retryDeadline = Date.now() + TUNNEL_START_LIMIT_MS
    } else if (!audioUnlocked) {
      unlockAudioForGesture(el)
    }
    shouldPlay = true
    state.value = 'connecting'
    void connect()
  }

  function pause(): void {
    const wasActive = shouldPlay
    stopCatchupTimer()
    resetPlaybackRate()
    attempt++
    closeMp3Stream()
    shouldPlay = false
    resumableUntil = 0
    unlocking = false
    clearReconnect()
    clearStalledTimer()
    if (audioEl) {
      audioEl.muted = false
      if (silentBlobUrl && audioEl.src === silentBlobUrl) {
        stopping = true
        audioEl.pause()
        audioEl.removeAttribute('src')
        stopping = false
      } else {
        audioEl.pause()
      }
    }
    if (wasActive) {
      state.value = 'paused'
      setPlaybackState('paused')
    }
  }

  function teardownAudio(): void {
    attempt++
    closeMp3Stream()
    clearReconnect()
    clearStalledTimer()
    stopCatchupTimer()
    resetPlaybackRate()
    unlocking = false
    stopping = true
    if (audioEl) {
      audioEl.pause()
      audioEl.removeAttribute('src')
      audioEl.load()
      audioEl.muted = false
    }
    stopping = false
    releaseWakeLock()
    setPlaybackState('none')
  }

  function stop(): void {
    shouldPlay = false
    resumableUntil = 0
    audioUnlocked = false
    awaitingStart.value = false
    stopCatchupTimer()
    catchupStutters = 0
    catchupDoneForConnection = false
    stutteredInConnection = false
    catchupStartedAt = 0
    teardownAudio()
    state.value = 'idle'
  }

  function toggle(): void {
    if (listening.value) stop()
    else listen()
  }

  function setSource(next: LiveMassSource): void {
    if (source.value === next) return
    stop()
    source.value = next
    addressError.value = false
  }

  function setAddress(value: string): void {
    if (address.value !== value) {
      awaitingStart.value = false
      resumableUntil = 0
    }
    address.value = value
  }

  /** Parowanie z kodu QR albo linku (ADR-0114): stary strumień milknie, bez autoodtwarzania. */
  function pair(next: LiveMassPairing): void {
    stop()
    source.value = next.source
    addressError.value = false
    if (next.source === 'address') {
      address.value = next.address
      localStorage.setItem(ADDRESS_KEY, next.address)
    }
  }

  function clearAddress(): void {
    resumableUntil = 0
    address.value = ''
    addressError.value = false
    localStorage.removeItem(ADDRESS_KEY)
  }

  function setVolume(value: number): void {
    volume.value = value
    if (audioEl) audioEl.volume = value / 100
  }

  /** Zwraca, czy transmisja trwa; `null`, gdy API nie odpowiada. */
  async function refreshStatus(): Promise<boolean | null> {
    const res = await adapter.getStatus()
    if (!res.ok) return null
    live.value = res.data.live
    mode.value = res.data.mode
    if (resumable() && live.value && source.value === 'server') resume(RECONNECT_LIMIT_MS)
    return res.data.live
  }

  /** Status Icecasta dotyczy tylko źródła Serwer; Adres (Tunel) nie odpytuje API (#664). */
  function ensureStatusPolling(): void {
    pollingRequested = true
    if (pollTimer || document.hidden || source.value !== 'server') return
    pollTimer = setInterval(() => void refreshStatus(), STATUS_POLL_MS)
  }

  function stopPollTimer(): void {
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
  }

  function releaseStatusPolling(): void {
    pollingRequested = false
    stopPollTimer()
  }

  async function requestWakeLock(): Promise<void> {
    if (!wakeLockSupported.value || wakeLockSentinel) return
    try {
      wakeLockSentinel = await navigator.wakeLock.request('screen')
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null
      })
    } catch {
      wakeLockSentinel = null
    }
  }

  function releaseWakeLock(): void {
    try {
      void wakeLockSentinel?.release()
    } catch {
      /* przeglądarka już zwolniła blokadę */
    }
    wakeLockSentinel = null
  }

  function setKeepAwake(enabled: boolean): void {
    keepAwake.value = enabled
    if (!enabled) {
      releaseWakeLock()
      return
    }
    if (shouldPlay && state.value !== 'error') void requestWakeLock()
  }

  /** Ukryta karta oszczędza baterię i sieć; powrót wznawia polling i zerwane połączenie. */
  function onVisibilityChange(): void {
    if (document.hidden) {
      stopPollTimer()
      return
    }
    if (pollingRequested && source.value === 'server') {
      ensureStatusPolling()
      void refreshStatus()
    } else if (resumable() && source.value === 'server') {
      void refreshStatus()
    }
    // iPhone usypia stronę przy zgaszonym ekranie; przy tunelu nie ma statusu, więc jedna próba.
    if (resumable() && source.value === 'address') {
      resume(0)
      return
    }
    if (keepAwake.value && shouldPlay && state.value !== 'error') void requestWakeLock()
    if (shouldPlay && audioEl?.paused && state.value === 'reconnecting') {
      if (awaitingStart.value && Date.now() >= retryDeadline) {
        stopWithError()
        return
      }
      clearReconnect()
      void connect()
    }
  }

  function onOnline(): void {
    if (resumable()) {
      if (state.value === 'idle') void refreshStatus()
      else resume(RECONNECT_LIMIT_MS)
      return
    }
    if (shouldPlay && (state.value === 'reconnecting' || state.value === 'error')) {
      if (awaitingStart.value && Date.now() >= retryDeadline) {
        stopWithError()
        return
      }
      reconnects = 0
      if (!awaitingStart.value) {
        retryDeadline = Date.now() + RECONNECT_LIMIT_MS
      }
      state.value = 'reconnecting'
      clearReconnect()
      clearStalledTimer()
      void connect()
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline)
  }

  /** Czyszczenie w testach: zdejmuje listenery i usuwa element audio z DOM. */
  function dispose(): void {
    stop()
    releaseStatusPolling()
    if (silentBlobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(silentBlobUrl)
      } catch {
        /* ignoruj błąd zwolnienia */
      }
      silentBlobUrl = null
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline)
    }
    if (audioEl) {
      audioEl.removeEventListener('play', onPlay)
      audioEl.removeEventListener('playing', onPlaying)
      audioEl.removeEventListener('pause', onPause)
      audioEl.removeEventListener('error', onDropped)
      audioEl.removeEventListener('ended', onDropped)
      audioEl.removeEventListener('stalled', onStalled)
      audioEl.removeEventListener('waiting', onWaiting)
      audioEl.removeEventListener('timeupdate', onTimeUpdate)
      audioEl.removeEventListener('canplay', clearStalledTimer)
      audioEl.remove()
      audioEl = null
    }
  }

  return {
    state,
    source,
    address,
    addressError,
    volume,
    live,
    mode,
    listening,
    keepAwake,
    awaitingStart,
    wakeLockSupported,
    activeInBackground,
    ensureStatusPolling,
    releaseStatusPolling,
    refreshStatus,
    listen,
    pause,
    stop,
    toggle,
    setSource,
    setAddress,
    pair,
    clearAddress,
    setVolume,
    setKeepAwake,
    dispose,
  }
}

/** Interfejs odtwarzacza widziany przez komponenty: wartości bez refów (Pinia je rozpakowuje). */
export type LiveMassPlayer = UnwrapRef<ReturnType<typeof createLiveMassPlayer>>
