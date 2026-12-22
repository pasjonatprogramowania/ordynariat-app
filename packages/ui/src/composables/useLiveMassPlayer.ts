/**
 * Trwały odtwarzacz transmisji mszy (#617, ADR-0112), wspólny dla aplikacji
 * pielgrzyma i panelu organizatora: element `<audio>` żyje poza cyklem życia
 * widoku, więc zmiana zakładki ani zgaszony ekran nie przerywają dźwięku.
 * Fabryka nie zna Pinii ani aplikacji - źródło statusu i biletu podaje adapter.
 * Obsługuje Media Session API, ponowne łączenie po zerwaniu i opcjonalny Wake Lock.
 */
import { computed, ref, type UnwrapRef } from 'vue'
import type { LiveMassPairing } from './liveMassPairing'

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
export const MAX_RECONNECTS = 5
export const ADDRESS_KEY = 'ordynariat.liveMass.address'

type PlaybackState = 'playing' | 'paused' | 'none'

export const createLiveMassPlayer = (adapter: LiveMassAdapter) => {
  const state = ref<LiveMassPlayerState>('idle')
  const source = ref<LiveMassSource>('server')
  const address = ref(localStorage.getItem(ADDRESS_KEY) ?? '')
  const addressError = ref(false)
  const volume = ref(100)
  const live = ref(false)
  const mode = ref<LiveMassMode>('machine')
  const keepAwake = ref(false)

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
  let reconnects = 0
  /** Każde Słuchaj/Zatrzymaj unieważnia lotne żądanie biletu. */
  let attempt = 0
  /** Użytkownik chce słuchać - odróżnia pauzę systemową od świadomego stopu. */
  let shouldPlay = false
  let stopping = false
  let wakeLockSentinel: WakeLockSentinel | null = null
  /** Panel mszy poprosił o polling — ukrycie karty tylko wstrzymuje timer. */
  let pollingRequested = false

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

  function onPlaying(): void {
    reconnects = 0
    state.value = 'playing'
    setPlaybackState('playing')
  }

  /** Zewnętrzna pauza: połączenie telefoniczne, odłączenie słuchawek, system. */
  function onPause(): void {
    if (!shouldPlay || stopping || audioEl?.ended || audioEl?.error) return
    state.value = 'paused'
    setPlaybackState('paused')
  }

  /** Zerwany strumień (słaby zasięg, koniec transmisji): nowy bilet po chwili, z limitem prób. */
  function onDropped(ev?: Event): void {
    if (!shouldPlay) return
    // Chromium potrafi wyemitować `pause` tuż przed `ended`/`error` przy zerwaniu
    // źródła Icecasta — taki spadek musi nadal uruchamiać ponowne łączenie.
    const streamInterrupted =
      ev?.type === 'ended' || ev?.type === 'error' || Boolean(audioEl?.ended || audioEl?.error)
    const canReconnect =
      state.value === 'playing' ||
      state.value === 'connecting' ||
      state.value === 'reconnecting' ||
      (state.value === 'paused' && streamInterrupted)
    if (!canReconnect) return
    if (reconnects >= MAX_RECONNECTS) {
      stop()
      state.value = 'error'
      return
    }
    reconnects++
    state.value = 'reconnecting'
    clearReconnect()
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      void connect()
    }, RECONNECT_DELAY_MS)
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
    el.addEventListener('playing', onPlaying)
    el.addEventListener('pause', onPause)
    el.addEventListener('error', onDropped)
    el.addEventListener('ended', onDropped)
    el.addEventListener('stalled', onDropped)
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

  async function connect(): Promise<void> {
    const current = ++attempt
    const el = ensureAudio()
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
      const res = await adapter.getTicket()
      if (current !== attempt) return
      if (!res.ok) {
        if (state.value === 'reconnecting' && shouldPlay) onDropped()
        else state.value = 'error'
        return
      }
      url = new URL(res.data.streamUrl, adapter.getBaseUrl()).href
    }
    el.src = url
    el.volume = volume.value / 100
    try {
      await el.play()
    } catch {
      if (current !== attempt) return
      if (state.value === 'reconnecting' && shouldPlay) onDropped()
      else state.value = 'error'
    }
  }

  function listen(): void {
    clearReconnect()
    reconnects = 0
    ensureAudio()
    if (source.value === 'address') {
      const value = normalizedAddress()
      if (!value) {
        addressError.value = true
        state.value = 'error'
        return
      }
      addressError.value = false
      localStorage.setItem(ADDRESS_KEY, value)
    }
    shouldPlay = true
    state.value = 'connecting'
    void connect()
  }

  function pause(): void {
    const wasActive = shouldPlay
    shouldPlay = false
    clearReconnect()
    if (audioEl) audioEl.pause()
    if (wasActive) {
      state.value = 'paused'
      setPlaybackState('paused')
    }
  }

  function stop(): void {
    attempt++
    clearReconnect()
    shouldPlay = false
    stopping = true
    if (audioEl) {
      audioEl.pause()
      audioEl.removeAttribute('src')
      audioEl.load()
    }
    stopping = false
    state.value = 'idle'
    releaseWakeLock()
    setPlaybackState('none')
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
    address.value = ''
    addressError.value = false
    localStorage.removeItem(ADDRESS_KEY)
  }

  function setVolume(value: number): void {
    volume.value = value
    if (audioEl) audioEl.volume = value / 100
  }

  async function refreshStatus(): Promise<void> {
    const res = await adapter.getStatus()
    if (res.ok) {
      live.value = res.data.live
      mode.value = res.data.mode
    }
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
    if (shouldPlay) void requestWakeLock()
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
    }
    if (keepAwake.value && shouldPlay) void requestWakeLock()
    if (shouldPlay && audioEl?.paused && state.value === 'reconnecting') {
      clearReconnect()
      void connect()
    }
  }

  function onOnline(): void {
    if (shouldPlay && (state.value === 'reconnecting' || state.value === 'error')) {
      clearReconnect()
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
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline)
    }
    if (audioEl) {
      audioEl.removeEventListener('playing', onPlaying)
      audioEl.removeEventListener('pause', onPause)
      audioEl.removeEventListener('error', onDropped)
      audioEl.removeEventListener('ended', onDropped)
      audioEl.removeEventListener('stalled', onDropped)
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
