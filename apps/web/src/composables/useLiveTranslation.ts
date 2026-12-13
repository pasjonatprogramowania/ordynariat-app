import { computed, getCurrentScope, onScopeDispose, ref, watch } from 'vue'
import { getActivePinia } from 'pinia'
import {
  CLOUDFLARE_CONSENT_VERSION,
  CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY,
  LIVE_FRAME_SAMPLES,
  LIVE_PROVIDER_STORAGE_KEY,
  LIVE_SAMPLE_RATE,
  LIVE_SOURCE_LANGUAGES,
  LIVE_STT_SIZE_STORAGE_KEY,
  STT_MODEL_ID,
  TRANSLATION_MODEL_ID,
  createLiveVadState,
  encodePcm16WavBase64,
  fallbackSttSize,
  flushLiveVad,
  pushLiveVadFrame,
  resolveLocalSttModel,
  resolveTranscriptionProvider,
  type AiExecutionProvider,
  type LiveSourceLang,
  type LiveStage,
  type LiveSubtitle,
  type LocalSttSize,
  type TranslatorWorkerResponse,
} from '@ordynariat/shared'
import type { CloudflareAiRepository } from '@ordynariat/api-client'
import type { WorkerLike } from './useLocalTranslator'
import { useModelDownloadsStore } from '@/stores/modelDownloads'
import { sessionClient, useSessionStore } from '@/stores/session'

export type LiveStatus = 'idle' | 'checking' | 'downloading' | 'loading' | 'listening' | 'paused' | 'error'

export interface LiveCapture {
  pause(): Promise<void>
  resume(): Promise<void>
  stop(): Promise<void>
}

export interface WakeLockLike {
  release(): Promise<void>
  addEventListener?(type: 'release', listener: () => void): void
  removeEventListener?(type: 'release', listener: () => void): void
}

export interface UseLiveTranslationOptions {
  workerFactory?: () => WorkerLike
  createCapture?: (onFrame: (samples: Float32Array) => void) => Promise<LiveCapture>
  requestWakeLock?: () => Promise<WakeLockLike | null>
  cloudflareClient?: Pick<CloudflareAiRepository, 'getStatus' | 'transcribe'>
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  isAuthenticated?: () => boolean
  isOnline?: () => boolean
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
    try {
      context = new AudioContext({ sampleRate: LIVE_SAMPLE_RATE })
    } catch (error) {
      if (error instanceof Error && error.name === 'NotSupportedError') throw unsupportedSampleRate()
      throw error
    }
    if (context.sampleRate !== LIVE_SAMPLE_RATE) {
      throw unsupportedSampleRate()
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

function hasWakeLock(value: unknown): value is NavigatorWithWakeLock {
  if (typeof value !== 'object' || value === null || !('wakeLock' in value)) return false
  const candidate = value.wakeLock
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    'request' in candidate &&
    typeof candidate.request === 'function'
  )
}

async function requestScreenWakeLock(): Promise<WakeLockLike | null> {
  if (typeof navigator === 'undefined' || !hasWakeLock(navigator)) return null
  try {
    return await navigator.wakeLock.request('screen')
  } catch {
    return null
  }
}

const MIC_ERRORS: Record<string, string> = {
  NotAllowedError: 'Brak dostępu do mikrofonu. Włącz go w ustawieniach przeglądarki.',
  NotFoundError: 'Nie znaleziono mikrofonu w tym urządzeniu.',
  MIC_UNAVAILABLE: 'Ta przeglądarka nie udostępnia mikrofonu.',
  MIC_SAMPLE_RATE_UNSUPPORTED: 'To urządzenie nie obsługuje nagrywania w 16 kHz, którego wymaga tryb Msza.',
}

function unsupportedSampleRate(): Error {
  const error = new Error('MIC_SAMPLE_RATE_UNSUPPORTED')
  error.name = 'MIC_SAMPLE_RATE_UNSUPPORTED'
  return error
}

/**
 * Steruje trybem „Msza” (issue #409): modele, mikrofon, napisy i Wake Lock.
 * Worker powstaje leniwie; pobieranie modeli wyłącznie po jawnej akcji użytkownika.
 */
export function useLiveTranslation(options: UseLiveTranslationOptions = {}) {
  const workerFactory = options.workerFactory ?? createDefaultWorker
  const createCapture = options.createCapture ?? createMicrophoneCapture
  const requestWakeLock = options.requestWakeLock ?? requestScreenWakeLock
  const storage =
    options.storage !== undefined
      ? options.storage
      : typeof globalThis.localStorage !== 'undefined'
        ? globalThis.localStorage
        : null
  const session = getActivePinia() ? useSessionStore() : null

  const readSttSize = (): LocalSttSize => {
    const saved = storage?.getItem(LIVE_STT_SIZE_STORAGE_KEY)
    return saved === 'accurate' ||
      saved === 'precise' ||
      saved === 'large' ||
      saved === 'largePlus' ||
      saved === 'fast'
      ? saved
      : 'fast'
  }
  const readProviderPref = (): AiExecutionProvider => {
    const saved = storage?.getItem(LIVE_PROVIDER_STORAGE_KEY)
    return saved === 'cloudflare' || saved === 'local' || saved === 'auto' ? saved : 'auto'
  }

  let cfRepoPromise: Promise<Pick<CloudflareAiRepository, 'getStatus' | 'transcribe'>> | null = null
  const getCloudflareClient = (): Promise<Pick<CloudflareAiRepository, 'getStatus' | 'transcribe'>> => {
    if (options.cloudflareClient) return Promise.resolve(options.cloudflareClient)
    cfRepoPromise ??= import('@ordynariat/api-client').then(
      (m) => new m.CloudflareAiRepository(sessionClient),
    )
    return cfRepoPromise
  }

  const checkOnline = (): boolean =>
    options.isOnline
      ? options.isOnline()
      : typeof navigator === 'undefined'
        ? true
        : navigator.onLine !== false
  const checkAuth = (): boolean =>
    options.isAuthenticated ? options.isAuthenticated() : Boolean(session?.isAuthenticated)

  const status = ref<LiveStatus>('idle')
  const modelsReady = ref(false)
  const sttCached = ref(false)
  const mtCached = ref(false)
  const downloadStage = ref<'stt' | 'mt' | null>(null)
  const downloadFile = ref('')
  const downloadProgress = ref(0)
  const activeStage = ref<LiveStage | null>(null)
  const subtitles = ref<LiveSubtitle[]>([])
  const error = ref('')
  const fallbackNotice = ref('')
  const sourceLang = ref<LiveSourceLang>('fr')
  const sttSize = ref<LocalSttSize>(readSttSize())
  const selectedSttModel = computed(() => resolveLocalSttModel(sttSize.value))
  const providerPreference = ref<AiExecutionProvider>(readProviderPref())
  const isOnlineState = ref(checkOnline())
  const cloudflareAvailable = ref(false)
  const cloudflareConsent = ref(
    storage?.getItem(CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY) === CLOUDFLARE_CONSENT_VERSION,
  )
  const activeProvider = computed<'cloudflare' | 'local'>(() =>
    resolveTranscriptionProvider({
      isAuthenticated: checkAuth(),
      isOnline: isOnlineState.value,
      cloudflareAvailable: cloudflareAvailable.value,
      preference: providerPreference.value,
    }),
  )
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
  let detachWakeLockRelease: (() => void) | null = null
  let sessionActive = false
  let captureToken = 0
  let cloudVad = createLiveVadState()
  let cloudQueue: Array<{ samples: Float32Array; enqueuedAt: number }> = []
  let cloudProcessing: Promise<void> | null = null
  let cloudAbort: AbortController | null = null
  let cloudSegmentId = 0
  let activeRunProvider: 'cloudflare' | 'local' = 'local'

  const releaseWakeLock = async (): Promise<void> => {
    const current = wakeLock
    wakeLock = null
    wakeLockActive.value = false
    detachWakeLockRelease?.()
    detachWakeLockRelease = null
    if (!current) return
    await current.release().catch(() => undefined)
  }

  const acquireWakeLock = async (): Promise<void> => {
    if (wakeLock) return
    const sentinel = await requestWakeLock()
    if (!sentinel) {
      wakeLockActive.value = false
      return
    }
    // Sesja skończyła się, zanim prośba wróciła (albo lock założył się równolegle): nie trzymamy osieroconego locka.
    if (wakeLock || status.value !== 'listening') {
      await sentinel.release().catch(() => undefined)
      return
    }
    // System zwalnia ekran sam (np. po zejściu karty w tło) — czyścimy wskaźnik i referencję.
    const onRelease = (): void => {
      if (wakeLock !== sentinel) return
      wakeLock = null
      wakeLockActive.value = false
      detachWakeLockRelease = null
    }
    sentinel.addEventListener?.('release', onRelease)
    detachWakeLockRelease = () => sentinel.removeEventListener?.('release', onRelease)
    wakeLock = sentinel
    wakeLockActive.value = true
  }

  const refreshCloudflareStatus = async (): Promise<void> => {
    isOnlineState.value = checkOnline()
    if (!checkAuth() || !isOnlineState.value) {
      cloudflareAvailable.value = false
      return
    }
    try {
      const res = await (await getCloudflareClient()).getStatus()
      cloudflareAvailable.value = res.ok && res.data.enabled
    } catch {
      cloudflareAvailable.value = false
    }
  }

  const handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') return
    if (document.visibilityState !== 'visible' || status.value !== 'listening') return
    void acquireWakeLock()
  }

  const handleOnlineChange = (): void => {
    void refreshCloudflareStatus()
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnlineChange)
    window.addEventListener('offline', handleOnlineChange)
  }

  const stopCapture = async (): Promise<void> => {
    const current = capture
    capture = null
    // Lock zwalniamy od razu (synchroniczna część releaseWakeLock), zanim zatrzymanie strumienia się skończy.
    const released = releaseWakeLock()
    if (current) await current.stop().catch(() => undefined)
    await released
  }

  const fail = (
    message: string,
    code: 'OFFLINE_NO_MODELS' | 'OOM_FALLBACK' | 'RUNTIME_ERROR' = 'RUNTIME_ERROR',
  ): void => {
    const wasSession = sessionActive || status.value === 'loading'
    activeStage.value = null
    error.value = message
    status.value = 'error'
    if (code === 'OFFLINE_NO_MODELS') {
      modelsReady.value = false
      sttCached.value = false
    } else if (code === 'OOM_FALLBACK') {
      const safe = fallbackSttSize(sttSize.value)
      sttSize.value = safe
      storage?.setItem(LIVE_STT_SIZE_STORAGE_KEY, safe)
      fallbackNotice.value = message
    }
    sessionActive = false
    captureToken += 1
    cloudAbort?.abort()
    cloudAbort = null
    cloudQueue = []
    void stopCapture()
    if (wasSession && activeRunProvider === 'local') worker?.postMessage({ type: 'live-stop' })
  }

  const handleMessage = (event: MessageEvent<TranslatorWorkerResponse>): void => applyMessage(event.data)

  const applyMessage = (msg: TranslatorWorkerResponse): void => {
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
      case 'live-stage':
        activeStage.value = msg.stage
        break
      case 'live-ready':
        modelsReady.value = true
        sttCached.value = msg.sttCached
        mtCached.value = msg.mtCached
        activeStage.value = null
        void beginCapture()
        break
      case 'live-segment':
        activeStage.value = null
        subtitles.value = [...subtitles.value, msg.subtitle].slice(-200)
        latencyMs.value = msg.subtitle.latencyMs
        break
      case 'live-dropped':
        droppedCount.value += msg.count
        break
      case 'live-stopped':
        activeStage.value = null
        sessionActive = false
        if (status.value !== 'error') status.value = 'idle'
        break
      case 'live-error':
        fail(
          msg.message,
          msg.code === 'OFFLINE_NO_MODELS'
            ? 'OFFLINE_NO_MODELS'
            : msg.code === 'OOM_FALLBACK'
              ? 'OOM_FALLBACK'
              : 'RUNTIME_ERROR',
        )
        break
      case 'error':
        fail(
          msg.message,
          msg.code === 'OFFLINE_NO_MODELS'
            ? 'OFFLINE_NO_MODELS'
            : msg.code === 'OOM_FALLBACK'
              ? 'OOM_FALLBACK'
              : 'RUNTIME_ERROR',
        )
        break
    }
  }

  const ensureWorker = (): WorkerLike => {
    if (worker) return worker
    const created = workerFactory()
    created.onmessage = handleMessage
    created.onerror = () => {
      // Wątek po błędzie jest bezużyteczny — kończymy go, żeby next start utworzył nowy.
      const failed = worker
      worker = null
      failed?.terminate()
      fail('Błąd lokalnego wątku tłumaczenia mszy.')
    }
    worker = created
    return created
  }

  const fallbackToLocalFromCloud = async (reason: string): Promise<void> => {
    if (activeRunProvider !== 'cloudflare') return
    activeRunProvider = 'local'
    cloudAbort?.abort()
    cloudAbort = null
    cloudQueue = []
    providerPreference.value = 'local'
    storage?.setItem(LIVE_PROVIDER_STORAGE_KEY, 'local')
    fallbackNotice.value = reason
    sessionActive = false
    captureToken += 1
    await stopCapture()
    if (modelsReady.value) {
      status.value = 'loading'
      const sttId = selectedSttModel.value.modelId
      ensureWorker().postMessage(
        sttId === STT_MODEL_ID
          ? { type: 'live-start', sourceLang: sourceLang.value, targetLang: 'pl' }
          : { type: 'live-start', sourceLang: sourceLang.value, targetLang: 'pl', sttModelId: sttId },
      )
      return
    }
    status.value = 'idle'
    error.value = `${reason} Pobierz modele offline, aby kontynuować lokalnie.`
  }

  const processCloudQueue = async (token: number): Promise<void> => {
    try {
      while (token === captureToken && activeRunProvider === 'cloudflare' && cloudQueue.length > 0) {
        const item = cloudQueue.shift()
        if (!item) break
        if (!checkOnline()) {
          await fallbackToLocalFromCloud('Brak połączenia z internetem — przełączono na tryb lokalny.')
          return
        }
        cloudAbort = new AbortController()
        const client = await getCloudflareClient()
        const audioBase64 = encodePcm16WavBase64(item.samples, LIVE_SAMPLE_RATE)
        const res = await client.transcribe(
          {
            audioBase64,
            sourceLang: sourceLang.value,
            targetLang: 'pl',
          },
          cloudAbort.signal,
        )
        if (token !== captureToken || activeRunProvider !== 'cloudflare') return
        if (!res.ok) {
          if (res.error.status === 429) {
            await fallbackToLocalFromCloud(
              'Wyczerpano dzienny limit Cloudflare AI — przełączono na tryb lokalny.',
            )
            return
          }
          if (!checkOnline() || res.error.status === 0 || res.error.status === 503) {
            await fallbackToLocalFromCloud(
              'Cloudflare AI jest chwilowo niedostępne — przełączono na tryb lokalny.',
            )
            return
          }
          fail(res.error.message || 'Nie udało się przetłumaczyć fragmentu mowy.')
          return
        }
        if (res.data.translatedText) {
          cloudSegmentId += 1
          const latency = Math.max(1, Math.round(performance.now() - item.enqueuedAt))
          subtitles.value = [
            ...subtitles.value,
            {
              id: `cf-live-${cloudSegmentId}`,
              sourceText: res.data.sourceText,
              translatedText: res.data.translatedText,
              durationMs: Math.round((item.samples.length / LIVE_SAMPLE_RATE) * 1000),
              latencyMs: latency,
            },
          ].slice(-200)
          latencyMs.value = latency
        }
      }
    } finally {
      cloudProcessing = null
      if (token === captureToken && activeRunProvider === 'cloudflare' && cloudQueue.length > 0) {
        cloudProcessing = processCloudQueue(token)
      }
    }
  }

  const enqueueCloudSegment = (samples: Float32Array, token: number): void => {
    cloudQueue.push({ samples, enqueuedAt: performance.now() })
    if (cloudQueue.length > 4) {
      const dropped = cloudQueue.length - 4
      cloudQueue.splice(0, dropped)
      droppedCount.value += dropped
    }
    cloudProcessing ??= processCloudQueue(token)
  }

  async function beginCapture(): Promise<void> {
    const token = ++captureToken
    try {
      const nextCapture = await createCapture((samples) => {
        if (token !== captureToken) return
        if (activeRunProvider === 'cloudflare') {
          for (const segment of pushLiveVadFrame(cloudVad, samples)) {
            enqueueCloudSegment(segment, token)
          }
          return
        }
        const frame =
          samples.byteOffset === 0 && samples.byteLength === samples.buffer.byteLength
            ? samples
            : samples.slice()
        const buffer = frame.buffer
        if (!(buffer instanceof ArrayBuffer)) return
        ensureWorker().postMessage({ type: 'live-audio', samples: buffer, sampleRate: LIVE_SAMPLE_RATE }, [
          buffer,
        ])
      })
      if (token !== captureToken) {
        await nextCapture.stop().catch(() => undefined)
        return
      }
      capture = nextCapture
      sessionActive = true
      status.value = 'listening'
      error.value = ''
      await acquireWakeLock()
    } catch (err) {
      if (token !== captureToken) return
      const name = err instanceof Error ? err.name : ''
      fail(MIC_ERRORS[name] ?? 'Nie udało się uruchomić mikrofonu.')
    }
  }

  const checkModels = (): void => {
    status.value = 'checking'
    const sttId = selectedSttModel.value.modelId
    ensureWorker().postMessage(
      sttId === STT_MODEL_ID ? { type: 'check-cache' } : { type: 'check-cache', sttModelId: sttId },
    )
    void refreshCloudflareStatus()
  }

  const setSttSize = (size: LocalSttSize): void => {
    sttSize.value = size
    storage?.setItem(LIVE_STT_SIZE_STORAGE_KEY, size)
    checkModels()
  }

  const setProviderPreference = (pref: AiExecutionProvider): void => {
    providerPreference.value = pref
    storage?.setItem(LIVE_PROVIDER_STORAGE_KEY, pref)
    fallbackNotice.value = ''
    error.value = ''
  }

  const acceptCloudflareConsent = (): void => {
    cloudflareConsent.value = true
    storage?.setItem(CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY, CLOUDFLARE_CONSENT_VERSION)
    error.value = ''
  }

  const revokeCloudflareConsent = (): void => {
    cloudflareConsent.value = false
    storage?.removeItem(CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY)
  }

  const downloadModels = (): void => {
    if (isBusy.value) return
    error.value = ''
    const sttId = selectedSttModel.value.modelId
    if (sttId === STT_MODEL_ID) downloads.start('live')
    else downloads.start('live', sttId)
  }

  const clearModels = (): void => {
    if (isBusy.value) return
    error.value = ''
    status.value = 'checking'
    const sttId = selectedSttModel.value.modelId
    ensureWorker().postMessage(
      sttId === STT_MODEL_ID
        ? { type: 'clear-live-models' }
        : { type: 'clear-live-models', sttModelId: sttId },
    )
  }

  // Pobieranie żyje w store (ADR-0073): kompozycja tylko odzwierciedla jego stan,
  // reagując na przejścia (nie na stan zastany przy montowaniu widoku).
  const downloads = useModelDownloadsStore()
  watch(
    () => ({ ...downloads.jobs.live }),
    (job, prev) => {
      if (job.state === 'downloading') {
        status.value = 'downloading'
        downloadStage.value = job.stage === 'stt' || job.stage === 'mt' ? job.stage : null
        downloadFile.value = job.file
        downloadProgress.value = job.progress
        return
      }
      if (!prev || prev.state === job.state) return
      downloadStage.value = null
      downloadFile.value = ''
      if (job.state === 'done') applyMessage({ type: 'live-models-ready' })
      else if (job.state === 'idle') checkModels()
      else status.value = 'idle'
    },
    { immediate: true, flush: 'sync' },
  )

  const start = (): void => {
    if (isBusy.value || isSessionActive.value) return
    error.value = ''
    fallbackNotice.value = ''
    const chosen = activeProvider.value
    if (chosen === 'cloudflare' && !cloudflareConsent.value) {
      error.value = 'Potwierdź zgodę na wysyłanie dźwięku do Cloudflare Workers AI lub wybierz tryb lokalny.'
      return
    }
    subtitles.value = []
    latencyMs.value = 0
    droppedCount.value = 0
    activeRunProvider = chosen
    if (chosen === 'cloudflare') {
      cloudVad = createLiveVadState()
      cloudQueue = []
      status.value = 'loading'
      void beginCapture()
      return
    }
    activeStage.value = 'loading-stt'
    status.value = 'loading'
    const sttId = selectedSttModel.value.modelId
    ensureWorker().postMessage(
      sttId === STT_MODEL_ID
        ? { type: 'live-start', sourceLang: sourceLang.value, targetLang: 'pl' }
        : { type: 'live-start', sourceLang: sourceLang.value, targetLang: 'pl', sttModelId: sttId },
    )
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
    activeStage.value = null
    status.value = 'loading'
    sessionActive = false
    if (activeRunProvider === 'cloudflare') {
      const token = captureToken
      for (const segment of flushLiveVad(cloudVad)) enqueueCloudSegment(segment, token)
      void stopCapture().then(async () => {
        if (cloudProcessing) await cloudProcessing.catch(() => undefined)
        captureToken += 1
        cloudAbort = null
        if (status.value !== 'error') status.value = 'idle'
      })
      return
    }
    captureToken += 1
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
    if (
      !element ||
      !('scrollHeight' in element) ||
      !('scrollTop' in element) ||
      !('clientHeight' in element)
    ) {
      return
    }
    const { scrollHeight, scrollTop, clientHeight } = element
    if (
      typeof scrollHeight !== 'number' ||
      typeof scrollTop !== 'number' ||
      typeof clientHeight !== 'number'
    ) {
      return
    }
    autoScroll.value = scrollHeight - scrollTop - clientHeight < 48
  }

  const dispose = (): void => {
    captureToken += 1
    cloudAbort?.abort()
    cloudAbort = null
    void stopCapture()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnlineChange)
      window.removeEventListener('offline', handleOnlineChange)
    }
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
    activeStage,
    subtitles,
    error,
    fallbackNotice,
    sourceLang,
    sttSize,
    selectedSttModel,
    providerPreference,
    cloudflareAvailable,
    cloudflareConsent,
    activeProvider,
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
    refreshCloudflareStatus,
    setSttSize,
    setProviderPreference,
    acceptCloudflareConsent,
    revokeCloudflareConsent,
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
