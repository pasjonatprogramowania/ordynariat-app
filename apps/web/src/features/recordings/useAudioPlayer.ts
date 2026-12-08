// Odtwarzacz nagrań: stan i sterowanie jednym HTMLAudioElement (ADR-0069).
import { ref, type Ref } from 'vue'

/** Dozwolone prędkości odtwarzania. */
export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5] as const

/** Prędkość odtwarzania z listy dozwolonych wartości. */
export type PlaybackRate = (typeof PLAYBACK_RATES)[number]

/** Pojedyncze nagranie do odtworzenia. */
export interface AudioTrack {
  id: string
  src: string
  title: string
}

/** Opcje kompozycji — atrapa elementu audio i zegar ułatwiają testy. */
export interface AudioPlayerOptions {
  createAudio?: () => HTMLAudioElement
  onProgress?: (trackId: string, seconds: number) => void
  /** Wołane po zakończeniu utworu - widok odtwarza następny. */
  onEnded?: () => void
  now?: () => number
}

/** Minimalny odstęp między zapisami postępu odtwarzania (ms). */
const PROGRESS_INTERVAL_MS = 5000

/**
 * Kompozycja odtwarzacza nagrań na jednym elemencie audio.
 * Stan odtwarzania pochodzi ze zdarzeń elementu, nie z wywołań API.
 */
export function useAudioPlayer(options: AudioPlayerOptions = {}): {
  current: Ref<AudioTrack | null>
  playing: Ref<boolean>
  currentTime: Ref<number>
  duration: Ref<number>
  rate: Ref<PlaybackRate>
  load(track: AudioTrack, startAt?: number): void
  play(): Promise<void>
  pause(): void
  toggle(): Promise<void>
  seek(seconds: number): void
  setRate(rate: number): void
  stop(): void
  dispose(): void
} {
  const createAudio = options.createAudio ?? ((): HTMLAudioElement => new Audio())
  const now = options.now ?? ((): number => Date.now())
  const audio = createAudio()

  const current = ref<AudioTrack | null>(null)
  const playing = ref(false)
  const currentTime = ref(0)
  const duration = ref(0)
  const rate = ref<PlaybackRate>(1)

  // Pozycja do wznowienia czeka na metadane — przed nimi currentTime jest ignorowane.
  let pendingStartAt: number | null = null
  // Znacznik ostatniego zapisu postępu; -Infinity przepuszcza pierwszy zapis.
  let lastSavedAt = Number.NEGATIVE_INFINITY
  let disposed = false

  const handleTimeUpdate = (): void => {
    if (disposed) return
    currentTime.value = audio.currentTime
    const track = current.value
    if (options.onProgress && track) {
      const stamp = now()
      if (stamp - lastSavedAt >= PROGRESS_INTERVAL_MS) {
        lastSavedAt = stamp
        options.onProgress(track.id, audio.currentTime)
      }
    }
  }

  const handleLoadedMetadata = (): void => {
    if (disposed) return
    duration.value = Number.isFinite(audio.duration) ? audio.duration : 0
    if (pendingStartAt !== null) {
      const start = pendingStartAt
      pendingStartAt = null
      const upper = duration.value > 0 ? duration.value : Number.POSITIVE_INFINITY
      audio.currentTime = Math.min(Math.max(start, 0), upper)
      currentTime.value = audio.currentTime
    }
  }

  const handleError = (): void => {
    if (!disposed) playing.value = false
  }

  const handlePlay = (): void => {
    if (!disposed) playing.value = true
  }

  const handlePause = (): void => {
    if (!disposed) playing.value = false
  }

  const handleEnded = (): void => {
    if (disposed) return
    playing.value = false
    options.onEnded?.()
  }

  audio.addEventListener('timeupdate', handleTimeUpdate)
  audio.addEventListener('loadedmetadata', handleLoadedMetadata)
  audio.addEventListener('play', handlePlay)
  audio.addEventListener('pause', handlePause)
  audio.addEventListener('ended', handleEnded)
  audio.addEventListener('error', handleError)

  const load = (track: AudioTrack, startAt?: number): void => {
    // Zmiana źródła w trakcie odtwarzania bywa niespójna w WebView - najpierw pauza.
    audio.pause()
    current.value = track
    currentTime.value = 0
    duration.value = 0
    pendingStartAt = startAt ?? null
    // crossOrigin musi być ustawione przed src - inaczej przeglądarka pobiera
    // plik bez CORS, a audio z cache/206 nie zagra (ADR-0069 pkt 5).
    audio.crossOrigin = 'anonymous'
    audio.src = track.src
    audio.playbackRate = rate.value
  }

  const play = async (): Promise<void> => {
    try {
      await audio.play()
    } catch {
      // Przeglądarka może zablokować autoodtwarzanie — to nie jest błąd aplikacji.
      playing.value = false
    }
  }

  const pause = (): void => {
    audio.pause()
  }

  const toggle = async (): Promise<void> => {
    if (playing.value) {
      pause()
      return
    }
    await play()
  }

  const seek = (seconds: number): void => {
    const upper = duration.value > 0 ? duration.value : Number.POSITIVE_INFINITY
    audio.currentTime = Math.min(Math.max(seconds, 0), upper)
  }

  const setRate = (value: number): void => {
    const allowed = PLAYBACK_RATES.find((item) => item === value)
    if (allowed === undefined) throw new RangeError('Niedozwolona prędkość')
    rate.value = allowed
    audio.playbackRate = allowed
  }

  const stop = (): void => {
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    current.value = null
    playing.value = false
    currentTime.value = 0
    duration.value = 0
    pendingStartAt = null
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    audio.removeEventListener('timeupdate', handleTimeUpdate)
    audio.removeEventListener('loadedmetadata', handleLoadedMetadata)
    audio.removeEventListener('play', handlePlay)
    audio.removeEventListener('pause', handlePause)
    audio.removeEventListener('ended', handleEnded)
    audio.removeEventListener('error', handleError)
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    current.value = null
    playing.value = false
    currentTime.value = 0
    duration.value = 0
  }

  return {
    current,
    playing,
    currentTime,
    duration,
    rate,
    load,
    play,
    pause,
    toggle,
    seek,
    setRate,
    stop,
    dispose,
  }
}
