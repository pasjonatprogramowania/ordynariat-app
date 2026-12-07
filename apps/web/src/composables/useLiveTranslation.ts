import { computed, getCurrentScope, onScopeDispose, ref } from 'vue'
import {
  LIVE_FRAME_SAMPLES,
  LIVE_SAMPLE_RATE,
  LIVE_SOURCE_LANGUAGES,
  STT_MODEL_ID,
  TRANSLATION_MODEL_ID,
  type LiveSourceLang,
  type LiveSubtitle,
  type TranslatorWorkerResponse,
} from '@ordynariat/shared'
import type { WorkerLike } from './useLocalTranslator'

export type LiveStatus = 'idle' | 'checking' | 'downloading' | 'loading' | 'listening' | 'paused' | 'error'

export interface LiveCapture {
  pause(): Promise<void>
  resume(): Promise<void>
  stop(): Promise<void>
}

export interface WakeLockLike {
  release(): Promise<void>
  addEventListener?(type: 'release', listener: () => void): void
}

export interface UseLiveTranslationOptions {
  workerFactory?: () => WorkerLike
  createCapture?: (onFrame: (samples: Float32Array) => void) => Promise<LiveCapture>
  requestWakeLock?: () => Promise<WakeLockLike | null>
}

interface NavigatorWithWakeLock {
  wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> }
}

const createDefaultWorker = (): WorkerLike =>
  new Worker(new URL('../features/translator/localTranslator.worker.ts', import.meta.url), {
    type: 'module',
  })

/**
 * Domyślne przechwytywanie: mikrofon → AudioWorklet 16 kHz → paczki 64 ms.
 * Audio nie jest nigdzie zapisywane; strumień żyje tylko w pamięci urządzenia.
 */
async function createMicrophoneCapture(onFrame: (samples: Float32Array) => void): Promise<LiveCapture> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('MIC_UNAVAILABLE')
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video: false,
  })
  let context: AudioContext | null = null
  try {
    context = new AudioContext({ sampleRate: LIVE_SAMPLE_RATE })
    if (context.sampleRate !== LIVE_SAMPLE_RATE) {
      throw new Error('MIC_SAMPLE_RATE')
    }
    await context.audioWorklet.addModule(`${import.meta.env.BASE_URL}live-vad-worklet.js`)
    const source = context.createMediaStreamSource(stream)
    const node = new AudioWorkletNode(context, 'live-capture')
    const sink = context.createGain()
    sink.gain.value = 0
    source.connect(node).connect(sink).connect(context.destination)
    node.port.onmessage = (event: MessageEvent<Float32Array>) => {
      const frame = event.data
      if (frame instanceof Float32Array && frame.length === LIVE_FRAME_SAMPLES) onFrame(frame)
    }

    return {
      async pause() {
        await context?.suspend()
      },
      async resume() {
        await context?.resume()
      },
      async stop() {
        node.port.onmessage = null
        node.disconnect()
        source.disconnect()
        sink.disconnect()
        for (const track of stream.getTracks()) track.stop()
        await context?.close()
        context = null
      },
    }
  } catch (error) {
    for (const track of stream.getTracks()) track.stop()
    await context?.close()
    throw error
  }
}

async function requestScreenWakeLock(): Promise<WakeLockLike | null> {
  const wakeLock = (navigator as Navigator & NavigatorWithWakeLock).wakeLock
  if (!wakeLock) return null
  try {
    return await wakeLock.request('screen')
  } catch {
    return null
  }
}

const MIC_ERRORS: Record<string, string> = {
  NotAllowedError: 'Brak dostępu do mikrofonu. Włącz go w ustawieniach przeglądarki.',
  NotFoundError: 'Nie znaleziono mikrofonu w tym urządzeniu.',
  MIC_UNAVAILABLE: 'Ta przeglądarka nie udostępnia mikrofonu.',
  MIC_SAMPLE_RATE: 'Ta przeglądarka nie obsługuje strumienia 16 kHz potrzebnego do tłumaczenia.',
}

/**
 * Steruje trybem „Msza” (issue #409): modele, mikrofon, napisy i Wake Lock.
 * Worker powstaje leniwie; pobieranie modeli wyłącznie po jawnej akcji użytkownika.
 */
export function useLiveTranslation(options: UseLiveTranslationOptions = {}) {
  const workerFactory = options.workerFactory ?? createDefaultWorker
  const createCapture = options.createCapture ?? createMicrophoneCapture
  const requestWakeLock = options.requestWakeLock ?? requestScreenWakeLock

  const status = ref<LiveStatus>('idle')
  const modelsReady = ref(false)
  const sttCached = ref(false)
  const mtCached = ref(false)
  const downloadStage = ref<'stt' | 'mt' | null>(null)
  const downloadFile = ref('')
  const downloadProgress = ref(0)
  const subtitles = ref<LiveSubtitle[]>([])
  const error = ref('')
  const sourceLang = ref<LiveSourceLang>('fr')
  const fontScale = ref(1)
  const showOriginal = ref(false)
  const autoScroll = ref(true)
  const latencyMs = ref(0)
  const droppedCount = ref(0)
  const wakeLockActive = ref(false)

  const isBusy = computed(
    () => status.value === 'checking' || status.value === 'downloading' || status.value === 'loading',
  )
  const isSessionActive = computed(() => status.value === 'listening' || status.value === 'paused')

  let worker: WorkerLike | null = null
  let capture: LiveCapture | null = null
  let wakeLock: WakeLockLike | null = null
  let sessionActive = false

  const releaseWakeLock = async (): Promise<void> => {
    const current = wakeLock
    wakeLock = null
    wakeLockActive.value = false
    if (!current) return
    await current.release().catch(() => undefined)
  }

  const acquireWakeLock = async (): Promise<void> => {
    if (wakeLock) return
    wakeLock = await requestWakeLock()
    wakeLockActive.value = wakeLock !== null
  }

  const stopCapture = async (): Promise<void> => {
    const current = capture
    capture = null
    if (current) await current.stop().catch(() => undefined)
    await releaseWakeLock()
  }

  const fail = (message: string, code: 'OFFLINE_NO_MODELS' | 'RUNTIME_ERROR' = 'RUNTIME_ERROR'): void => {
    error.value = message
    status.value = 'error'
    if (code === 'OFFLINE_NO_MODELS') {
      modelsReady.value = false
      sttCached.value = false
    }
    sessionActive = false
    void stopCapture()
    worker?.postMessage({ type: 'live-stop' })
  }

  const handleMessage = (event: MessageEvent<TranslatorWorkerResponse>): void => {
    const msg = event.data
    switch (msg.type) {
      case 'cache-status':
        sttCached.value = msg.sttCached === true
        mtCached.value = msg.mtCached
        modelsReady.value = sttCached.value && mtCached.value
        if (status.value === 'checking') status.value = 'idle'
        break
      case 'download-progress':
        if (msg.stage === 'stt' || msg.stage === 'mt') {
          downloadStage.value = msg.stage
          downloadFile.value = msg.file
          downloadProgress.value = msg.overallProgress
          status.value = 'downloading'
        }
        break
      case 'live-models-ready':
        modelsReady.value = true
        sttCached.value = true
        mtCached.value = true
        downloadProgress.value = 100
        downloadStage.value = null
        status.value = 'idle'
        break
      case 'live-models-cleared':
        sttCached.value = false
        modelsReady.value = false
        status.value = 'idle'
        break
      case 'live-ready':
        modelsReady.value = true
        sttCached.value = msg.sttCached
        mtCached.value = msg.mtCached
        void beginCapture()
        break
      case 'live-segment':
        subtitles.value = [...subtitles.value, msg.subtitle].slice(-200)
        latencyMs.value = msg.subtitle.latencyMs
        break
      case 'live-dropped':
        droppedCount.value += msg.count
        break
      case 'live-stopped':
        sessionActive = false
        status.value = 'idle'
        break
      case 'live-error':
        fail(msg.message, msg.code === 'OFFLINE_NO_MODELS' ? 'OFFLINE_NO_MODELS' : 'RUNTIME_ERROR')
        break
      case 'error':
        fail(msg.message, msg.code === 'OFFLINE_NO_MODELS' ? 'OFFLINE_NO_MODELS' : 'RUNTIME_ERROR')
        break
    }
  }

  const ensureWorker = (): WorkerLike => {
    if (worker) return worker
    const created = workerFactory()
    created.onmessage = handleMessage
    created.onerror = () => fail('Błąd lokalnego wątku tłumaczenia mszy.')
    worker = created
    return created
  }

  async function beginCapture(): Promise<void> {
    try {
      capture = await createCapture((samples) => {
        const buffer = samples.buffer as ArrayBuffer
        ensureWorker().postMessage({ type: 'live-audio', samples: buffer, sampleRate: LIVE_SAMPLE_RATE }, [
          buffer,
        ])
      })
      sessionActive = true
      status.value = 'listening'
      error.value = ''
      await acquireWakeLock()
    } catch (err) {
      const name = err instanceof Error ? err.name : ''
      fail(MIC_ERRORS[name] ?? 'Nie udało się uruchomić mikrofonu.')
    }
  }

  const checkModels = (): void => {
    status.value = 'checking'
    ensureWorker().postMessage({ type: 'check-cache' })
  }

  const downloadModels = (): void => {
    error.value = ''
    downloadProgress.value = 0
    downloadStage.value = 'stt'
    status.value = 'downloading'
    ensureWorker().postMessage({ type: 'download-live-models' })
  }

  const clearModels = (): void => {
    error.value = ''
    status.value = 'checking'
    ensureWorker().postMessage({ type: 'clear-live-models' })
  }

  const start = (): void => {
    error.value = ''
    subtitles.value = []
    latencyMs.value = 0
    droppedCount.value = 0
    status.value = 'loading'
    ensureWorker().postMessage({ type: 'live-start', sourceLang: sourceLang.value, targetLang: 'pl' })
  }

  const pause = (): void => {
    if (!capture || status.value !== 'listening') return
    void capture.pause()
    status.value = 'paused'
    void releaseWakeLock()
  }

  const resume = (): void => {
    if (!capture || status.value !== 'paused') return
    void capture.resume()
    status.value = 'listening'
    void acquireWakeLock()
  }

  const stop = (): void => {
    if (!sessionActive && status.value !== 'loading') return
    status.value = 'loading'
    sessionActive = false
    void stopCapture()
    ensureWorker().postMessage({ type: 'live-stop' })
  }

  const setFontScale = (value: number): void => {
    fontScale.value = Math.min(1.8, Math.max(1, Math.round(value * 10) / 10))
  }

  const scrollToLatest = (element: HTMLElement | null): void => {
    if (!element) return
    element.scrollTop = element.scrollHeight
  }

  /** Ręczne przewinięcie w górę wstrzymuje auto-scroll; powrót na dół go włącza. */
  const handleScroll = (element: EventTarget | null): void => {
    if (!element) return
    const target = element as {
      scrollHeight?: unknown
      scrollTop?: unknown
      clientHeight?: unknown
    }
    if (
      typeof target.scrollHeight !== 'number' ||
      typeof target.scrollTop !== 'number' ||
      typeof target.clientHeight !== 'number'
    ) {
      return
    }
    const distance = target.scrollHeight - target.scrollTop - target.clientHeight
    autoScroll.value = distance < 48
  }

  const dispose = (): void => {
    void stopCapture()
    worker?.terminate()
    worker = null
  }

  if (getCurrentScope()) onScopeDispose(dispose)

  return {
    status,
    modelsReady,
    sttCached,
    mtCached,
    downloadStage,
    downloadFile,
    downloadProgress,
    subtitles,
    error,
    sourceLang,
    fontScale,
    showOriginal,
    autoScroll,
    latencyMs,
    droppedCount,
    wakeLockActive,
    isBusy,
    isSessionActive,
    sourceLanguages: LIVE_SOURCE_LANGUAGES,
    sttModelId: STT_MODEL_ID,
    translationModelId: TRANSLATION_MODEL_ID,
    checkModels,
    downloadModels,
    clearModels,
    start,
    pause,
    resume,
    stop,
    setFontScale,
    toggleOriginal: () => (showOriginal.value = !showOriginal.value),
    scrollToLatest,
    handleScroll,
    dispose,
  }
}
