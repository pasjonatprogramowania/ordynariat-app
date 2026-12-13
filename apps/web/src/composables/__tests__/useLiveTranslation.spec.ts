import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useModelDownloadsStore } from '@/stores/modelDownloads'
import {
  CLOUDFLARE_CONSENT_VERSION,
  CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY,
  LOCAL_STT_MODELS,
  type TranslatorWorkerRequest,
  type TranslatorWorkerResponse,
} from '@ordynariat/shared'
import { useLiveTranslation, type LiveCapture, type WakeLockLike } from '../useLiveTranslation'
import type { WorkerLike } from '../useLocalTranslator'

class FakeWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<TranslatorWorkerResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  readonly posted: TranslatorWorkerRequest[] = []

  postMessage(message: TranslatorWorkerRequest): void {
    this.posted.push(message)
  }

  terminate(): void {}

  emit(message: TranslatorWorkerResponse): void {
    this.onmessage?.({ data: message } as MessageEvent<TranslatorWorkerResponse>)
  }
}

class FakeWakeLock implements WakeLockLike {
  readonly listeners = new Set<() => void>()
  readonly release = vi.fn(async () => undefined)

  addEventListener(_type: 'release', listener: () => void): void {
    this.listeners.add(listener)
  }

  removeEventListener(_type: 'release', listener: () => void): void {
    this.listeners.delete(listener)
  }

  emitRelease(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

class FakeDocument extends EventTarget {
  visibilityState = 'visible'
}

function createHarness() {
  const worker = new FakeWorker()
  let frame: ((samples: Float32Array) => void) | null = null
  const capture: LiveCapture = {
    pause: vi.fn(async () => undefined),
    resume: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
  }
  const release = vi.fn(async () => undefined)
  const requestWakeLock = vi.fn(async (): Promise<WakeLockLike> => ({ release }))
  const live = useLiveTranslation({
    workerFactory: () => worker,
    createCapture: async (onFrame) => {
      frame = onFrame
      return capture
    },
    requestWakeLock,
  })
  return {
    worker,
    capture,
    release,
    requestWakeLock,
    live,
    sendFrame: (samples: Float32Array) => frame?.(samples),
    emit: (message: TranslatorWorkerResponse) => worker.emit(message),
  }
}

const flush = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
}

function createDeferredCaptureHarness() {
  const worker = new FakeWorker()
  const capture: LiveCapture = {
    pause: vi.fn(async () => undefined),
    resume: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
  }
  let resolveCreate: ((value: LiveCapture) => void) | null = null
  const createCapture = vi.fn(
    () =>
      new Promise<LiveCapture>((resolve) => {
        resolveCreate = resolve
      }),
  )
  const requestWakeLock = vi.fn(async (): Promise<WakeLockLike> => ({
    release: vi.fn(async () => undefined),
  }))
  const live = useLiveTranslation({
    workerFactory: () => worker,
    createCapture,
    requestWakeLock,
  })
  return {
    worker,
    capture,
    createCapture,
    requestWakeLock,
    live,
    resolveCreate: () => resolveCreate?.(capture),
    emit: (message: TranslatorWorkerResponse) => worker.emit(message),
  }
}

function createMicrophoneHarness(audioContext: unknown) {
  const worker = new FakeWorker()
  const trackStop = vi.fn()
  const getUserMedia = vi.fn(async () => ({
    getTracks: () => [{ stop: trackStop }],
  }))
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('AudioContext', audioContext)
  const requestWakeLock = vi.fn(async (): Promise<WakeLockLike> => ({
    release: vi.fn(async () => undefined),
  }))
  const live = useLiveTranslation({ workerFactory: () => worker, requestWakeLock })
  return { worker, trackStop, requestWakeLock, live }
}

const RATE_ERROR = 'To urządzenie nie obsługuje nagrywania w 16 kHz, którego wymaga tryb Msza.'

/** Osobny worker pobierania w store (ADR-0073). */
let downloadWorker: FakeWorker
beforeEach(() => {
  setActivePinia(createPinia())
  downloadWorker = new FakeWorker()
  useModelDownloadsStore().setWorkerFactory(() => downloadWorker)
})

describe('useLiveTranslation', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sprawdza cache i pokazuje gotowość dopiero z Whisperem i m2m100', () => {
    const { live, worker, emit } = createHarness()
    live.checkModels()
    expect(worker.posted.at(-1)).toEqual({ type: 'check-cache' })
    expect(live.status.value).toBe('checking')

    emit({ type: 'cache-status', ocrCached: false, mtCached: true, ready: false, sttCached: false })
    expect(live.modelsReady.value).toBe(false)
    expect(live.status.value).toBe('idle')

    live.checkModels()
    emit({ type: 'cache-status', ocrCached: false, mtCached: true, ready: false, sttCached: true })
    expect(live.modelsReady.value).toBe(true)
    expect(live.mtCached.value).toBe(true)
  })

  it('pobiera modele tylko po akcji użytkownika i śledzi postęp', () => {
    const { live } = createHarness()
    const emit = (message: TranslatorWorkerResponse) => downloadWorker.emit(message)
    live.downloadModels()
    expect(downloadWorker.posted.at(-1)).toEqual({ type: 'download-live-models' })
    expect(live.status.value).toBe('downloading')

    emit({
      type: 'download-progress',
      stage: 'stt',
      file: 'whisper-base',
      fileProgress: 40,
      overallProgress: 20,
    })
    expect(live.downloadStage.value).toBe('stt')
    expect(live.downloadProgress.value).toBe(20)

    emit({ type: 'live-models-ready' })
    expect(live.modelsReady.value).toBe(true)
    expect(live.status.value).toBe('idle')
  })

  it('start uruchamia mikrofon dopiero po załadowaniu modeli', async () => {
    const { live, worker, emit, requestWakeLock } = createHarness()
    emit({ type: 'cache-status', ocrCached: false, mtCached: true, ready: false, sttCached: true })
    live.start()
    expect(worker.posted.at(-1)).toEqual({ type: 'live-start', sourceLang: 'fr', targetLang: 'pl' })
    expect(live.status.value).toBe('loading')

    emit({ type: 'live-ready', sttCached: true, mtCached: true })
    await flush()
    expect(live.status.value).toBe('listening')
    expect(requestWakeLock).toHaveBeenCalledTimes(1)
  })

  it('przekazuje ramki audio do workera i dopisuje napisy', async () => {
    const { live, worker, emit, sendFrame } = createHarness()
    live.start()
    emit({ type: 'live-ready', sttCached: true, mtCached: true })
    await flush()

    const samples = new Float32Array(1024)
    sendFrame(samples)
    const audio = worker.posted.find((message) => message.type === 'live-audio')
    expect(audio).toMatchObject({ type: 'live-audio', sampleRate: 16000 })
    expect(audio && 'samples' in audio ? audio.samples.byteLength : 0).toBe(4096)

    emit({
      type: 'live-segment',
      subtitle: {
        id: 'live-1',
        sourceText: 'Bonjour',
        translatedText: 'Dzień dobry',
        durationMs: 2000,
        latencyMs: 1500,
      },
    })
    expect(live.subtitles.value).toHaveLength(1)
    expect(live.subtitles.value[0]?.translatedText).toBe('Dzień dobry')
    expect(live.latencyMs.value).toBe(1500)
  })

  it('pauza wstrzymuje mikrofon i Wake Lock, wznowienie je przywraca', async () => {
    const { live, emit, capture, release, requestWakeLock } = createHarness()
    live.start()
    emit({ type: 'live-ready', sttCached: true, mtCached: true })
    await flush()

    live.pause()
    expect(live.status.value).toBe('paused')
    expect(capture.pause).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledTimes(1)

    live.resume()
    expect(live.status.value).toBe('listening')
    expect(capture.resume).toHaveBeenCalledTimes(1)
    expect(requestWakeLock).toHaveBeenCalledTimes(2)
  })

  it('stop kończy strumień i wraca do idle po odpowiedzi workera', async () => {
    const { live, worker, emit, capture } = createHarness()
    live.start()
    emit({ type: 'live-ready', sttCached: true, mtCached: true })
    await flush()

    live.stop()
    expect(capture.stop).toHaveBeenCalledTimes(1)
    expect(worker.posted.at(-1)).toEqual({ type: 'live-stop' })
    expect(live.status.value).toBe('loading')

    emit({ type: 'live-stopped' })
    expect(live.status.value).toBe('idle')
  })

  it('błąd braku modeli czyści gotowość i pokazuje komunikat', () => {
    const { live, emit } = createHarness()
    live.checkModels()
    emit({
      type: 'live-error',
      code: 'OFFLINE_NO_MODELS',
      message: 'Modele mszy nie są pobrane.',
    })
    expect(live.error.value).toBe('Modele mszy nie są pobrane.')
    expect(live.status.value).toBe('error')
    expect(live.modelsReady.value).toBe(false)
  })

  it('ogranicza skalę czcionki i zatrzymuje auto-scroll przy przewinięciu w górę', () => {
    const { live } = createHarness()
    live.setFontScale(3)
    expect(live.fontScale.value).toBe(1.8)
    live.setFontScale(0.1)
    expect(live.fontScale.value).toBe(1)

    const element = {
      scrollHeight: 1000,
      scrollTop: 100,
      clientHeight: 400,
    } as HTMLElement
    live.handleScroll(element)
    expect(live.autoScroll.value).toBe(false)

    element.scrollTop = 600
    live.handleScroll(element)
    expect(live.autoScroll.value).toBe(true)
  })

  it('zwalnia Wake Lock przyznany po stopie, zanim sesja zdąży go przejąć', async () => {
    const worker = new FakeWorker()
    const capture: LiveCapture = {
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
    }
    const lock = new FakeWakeLock()
    let grantLock: (value: WakeLockLike) => void = () => undefined
    const requestWakeLock = vi.fn(
      () =>
        new Promise<WakeLockLike>((resolve) => {
          grantLock = resolve
        }),
    )
    const live = useLiveTranslation({
      workerFactory: () => worker,
      createCapture: async () => capture,
      requestWakeLock,
    })

    live.start()
    worker.emit({ type: 'live-ready', sttCached: true, mtCached: true })
    await vi.waitFor(() => expect(requestWakeLock).toHaveBeenCalledTimes(1))
    live.stop()
    grantLock(lock)

    await vi.waitFor(() => expect(lock.release).toHaveBeenCalledTimes(1))
    expect(live.wakeLockActive.value).toBe(false)
  })

  it('po stopie porzuca mikrofon utworzony po zatrzymaniu sesji', async () => {
    const { live, worker, capture, requestWakeLock, resolveCreate } = createDeferredCaptureHarness()
    live.start()
    worker.emit({ type: 'live-ready', sttCached: true, mtCached: true })
    live.stop()
    resolveCreate()
    await vi.waitFor(() => expect(capture.stop).toHaveBeenCalledTimes(1))
    expect(requestWakeLock).not.toHaveBeenCalled()
    expect(live.status.value).not.toBe('listening')
  })

  it('po dispose porzuca mikrofon utworzony po zamknięciu sesji', async () => {
    const { live, worker, capture, requestWakeLock, resolveCreate } = createDeferredCaptureHarness()
    live.start()
    worker.emit({ type: 'live-ready', sttCached: true, mtCached: true })
    live.dispose()
    resolveCreate()
    await vi.waitFor(() => expect(capture.stop).toHaveBeenCalledTimes(1))
    expect(requestWakeLock).not.toHaveBeenCalled()
    expect(live.status.value).not.toBe('listening')
  })

  it('zgłasza brak 16 kHz, gdy konstruktor AudioContext rzuca NotSupportedError', async () => {
    class UnsupportedAudioContext {
      constructor() {
        const error = new Error('unsupported sample rate')
        error.name = 'NotSupportedError'
        throw error
      }
    }
    const { live, worker, trackStop, requestWakeLock } = createMicrophoneHarness(UnsupportedAudioContext)
    live.start()
    worker.emit({ type: 'live-ready', sttCached: true, mtCached: true })
    await vi.waitFor(() => expect(live.status.value).toBe('error'))
    expect(live.error.value).toBe(RATE_ERROR)
    expect(requestWakeLock).not.toHaveBeenCalled()
    expect(worker.posted.some((message) => message.type === 'live-audio')).toBe(false)
    expect(trackStop).toHaveBeenCalled()
  })

  it('zamyka AudioContext o innym sampleRate i zgłasza brak 16 kHz', async () => {
    const close = vi.fn(async () => undefined)
    class WrongRateAudioContext {
      readonly sampleRate = 48000
      readonly close = close
    }
    const { live, worker, requestWakeLock } = createMicrophoneHarness(WrongRateAudioContext)
    live.start()
    worker.emit({ type: 'live-ready', sttCached: true, mtCached: true })
    await vi.waitFor(() => expect(live.status.value).toBe('error'))
    expect(close).toHaveBeenCalledTimes(1)
    expect(live.error.value).toBe(RATE_ERROR)
    expect(requestWakeLock).not.toHaveBeenCalled()
  })

  it('blokuje ponowny start i pobieranie modeli w trakcie pracy', () => {
    const { live, worker } = createHarness()
    live.start()
    live.start()
    expect(worker.posted.filter((message) => message.type === 'live-start')).toHaveLength(1)
    live.downloadModels()
    expect(worker.posted.some((message) => message.type === 'download-live-models')).toBe(false)
  })

  it('nie wysyła live-stop, gdy pobieranie modeli kończy się błędem', () => {
    const { live, worker } = createHarness()
    live.downloadModels()
    downloadWorker.emit({ type: 'error', code: 'RUNTIME_ERROR', message: 'Pobieranie nie powiodło się.' })
    // Błąd pobierania pokazuje komponent postępu ze store (ADR-0073), widok wraca do idle.
    expect(useModelDownloadsStore().jobs.live.state).toBe('error')
    expect(live.status.value).toBe('idle')
    expect(worker.posted.some((message) => message.type === 'live-stop')).toBe(false)
  })

  it('po błędzie odpowiedź live-stopped nie nadpisuje statusu error', () => {
    const { live, emit } = createHarness()
    live.checkModels()
    emit({ type: 'live-error', code: 'OFFLINE_NO_MODELS', message: 'Modele mszy nie są pobrane.' })
    emit({ type: 'live-stopped' })
    expect(live.status.value).toBe('error')
  })

  it('błąd workera kończy wątek i następny start tworzy nowy', () => {
    const workerFactory = vi.fn(() => new FakeWorker())
    const capture: LiveCapture = {
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
    }
    const live = useLiveTranslation({
      workerFactory,
      createCapture: async () => capture,
      requestWakeLock: async () => null,
    })
    live.start()
    const first = workerFactory.mock.results[0]?.value
    if (!first) throw new Error('brak workera')
    const terminate = vi.spyOn(first, 'terminate')
    first.onerror?.(new ErrorEvent('error'))
    expect(terminate).toHaveBeenCalledTimes(1)
    expect(live.status.value).toBe('error')

    live.start()
    expect(workerFactory).toHaveBeenCalledTimes(2)
  })

  it('zwolnienie Wake Lock przez system wyłącza wskaźnik', async () => {
    const sentinel = new FakeWakeLock()
    const requestWakeLock = vi.fn(async () => sentinel)
    const worker = new FakeWorker()
    const capture: LiveCapture = {
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
    }
    const live = useLiveTranslation({
      workerFactory: () => worker,
      createCapture: async () => capture,
      requestWakeLock,
    })
    live.start()
    worker.emit({ type: 'live-ready', sttCached: true, mtCached: true })
    await flush()
    expect(live.wakeLockActive.value).toBe(true)

    sentinel.emitRelease()
    expect(live.wakeLockActive.value).toBe(false)
  })

  it('po powrocie widoczności karty ponawia Wake Lock w trybie słuchania', async () => {
    const doc = new FakeDocument()
    vi.stubGlobal('document', doc)
    const sentinel = new FakeWakeLock()
    const requestWakeLock = vi.fn(async () => sentinel)
    const worker = new FakeWorker()
    const capture: LiveCapture = {
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
    }
    const live = useLiveTranslation({
      workerFactory: () => worker,
      createCapture: async () => capture,
      requestWakeLock,
    })
    live.start()
    worker.emit({ type: 'live-ready', sttCached: true, mtCached: true })
    await flush()
    expect(requestWakeLock).toHaveBeenCalledTimes(1)

    doc.visibilityState = 'hidden'
    doc.dispatchEvent(new Event('visibilitychange'))
    sentinel.emitRelease()
    doc.visibilityState = 'visible'
    doc.dispatchEvent(new Event('visibilitychange'))
    await flush()
    expect(requestWakeLock).toHaveBeenCalledTimes(2)
  })

  it('kopiuje widok Float32Array z przesunięciem przed przekazaniem bufora', async () => {
    const { live, worker, emit, sendFrame } = createHarness()
    live.start()
    emit({ type: 'live-ready', sttCached: true, mtCached: true })
    await flush()

    const backing = new Float32Array([0, 1, 2, 3, 4])
    const view = backing.subarray(1, 4)
    sendFrame(view)
    const audio = worker.posted.find((message) => message.type === 'live-audio')
    if (audio?.type !== 'live-audio') throw new Error('brak ramki audio')
    expect(Array.from(new Float32Array(audio.samples))).toEqual([1, 2, 3])
    expect(audio.samples.byteLength).toBe(view.byteLength)
  })

  it('śledzi etapy pracy Whisper + tłumacza (loading-stt, loading-mt, transcribing, translating)', async () => {
    const { live, emit } = createHarness()
    expect(live.activeStage.value).toBeNull()

    live.start()
    expect(live.activeStage.value).toBe('loading-stt')

    emit({ type: 'live-stage', stage: 'loading-mt' })
    expect(live.activeStage.value).toBe('loading-mt')

    emit({ type: 'live-ready', sttCached: true, mtCached: true })
    await flush()
    expect(live.activeStage.value).toBeNull()

    emit({ type: 'live-stage', stage: 'transcribing' })
    expect(live.activeStage.value).toBe('transcribing')

    emit({ type: 'live-stage', stage: 'translating' })
    expect(live.activeStage.value).toBe('translating')

    emit({
      type: 'live-segment',
      ...{
        subtitle: {
          id: 's1',
          sourceText: 'Bonjour',
          translatedText: 'Dzień dobry',
          durationMs: 1200,
          latencyMs: 300,
        },
      },
    })
    expect(live.activeStage.value).toBeNull()

    emit({ type: 'live-stage', stage: 'transcribing' })
    expect(live.activeStage.value).toBe('transcribing')
    emit({ type: 'live-stage', stage: null })
    expect(live.activeStage.value).toBeNull()
  })
})

describe('useLiveTranslation — rozmiar Whispera i provider Cloudflare (#486)', () => {
  const createMemoryStorage = () => {
    const map = new Map<string, string>()
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v)
      },
      removeItem: (k: string) => {
        map.delete(k)
      },
    }
  }

  it('wybór rozmiaru lokalnego Whispera (accurate/precise) zmienia model bez automatycznego pobierania', () => {
    setActivePinia(createPinia())
    const worker = new FakeWorker()
    const dlWorker = new FakeWorker()
    useModelDownloadsStore().setWorkerFactory(() => dlWorker)
    const storage = createMemoryStorage()
    const live = useLiveTranslation({
      workerFactory: () => worker,
      storage,
      isAuthenticated: () => false,
    })

    live.setSttSize('accurate')
    expect(live.selectedSttModel.value.modelId).toBe(LOCAL_STT_MODELS.accurate.modelId)
    expect(worker.posted.at(-1)).toEqual({
      type: 'check-cache',
      sttModelId: LOCAL_STT_MODELS.accurate.modelId,
    })
    expect(dlWorker.posted).toHaveLength(0)

    worker.emit({ type: 'cache-status', ocrCached: false, mtCached: false, sttCached: false, ready: false })
    live.downloadModels()
    expect(dlWorker.posted.at(-1)).toEqual({
      type: 'download-live-models',
      sttModelId: LOCAL_STT_MODELS.accurate.modelId,
    })
  })

  it('zalogowany online ze skonfigurowanym Cloudflare dostaje tryb chmurowy domyślnie i wymaga zgody', async () => {
    setActivePinia(createPinia())
    const worker = new FakeWorker()
    const transcribe = vi.fn().mockResolvedValue({
      ok: true,
      data: {
        sourceText: 'Bonjour',
        translatedText: 'Dzień dobry',
        sourceLang: 'fr',
        targetLang: 'pl',
      },
    })
    const live = useLiveTranslation({
      workerFactory: () => worker,
      storage: createMemoryStorage(),
      isAuthenticated: () => true,
      isOnline: () => true,
      cloudflareClient: {
        getStatus: vi.fn().mockResolvedValue({
          ok: true,
          data: {
            configured: true,
            enabled: true,
            chatModel: '@cf/google/gemma-4-26b-a4b-it',
            sttModel: '@cf/openai/whisper-large-v3-turbo',
            ocrModel: '@cf/google/gemma-4-26b-a4b-it',
          },
        }),
        transcribe,
      },
    })

    live.checkModels()
    worker.emit({ type: 'cache-status', ocrCached: false, mtCached: false, sttCached: false, ready: false })
    await flush()
    expect(live.activeProvider.value).toBe('cloudflare')

    // Bez zgody start nie uruchamia przechwytywania ani wysyłki do chmury.
    live.start()
    expect(live.error.value).toMatch(/zgod/i)
    expect(transcribe).not.toHaveBeenCalled()
  })

  it('gość lub offline przełącza automatycznie na tryb lokalny', async () => {
    setActivePinia(createPinia())
    const worker = new FakeWorker()
    const storage = createMemoryStorage()
    storage.setItem(CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY, CLOUDFLARE_CONSENT_VERSION)

    const guestLive = useLiveTranslation({
      workerFactory: () => worker,
      storage,
      isAuthenticated: () => false,
      isOnline: () => true,
      cloudflareClient: {
        getStatus: vi.fn(),
        transcribe: vi.fn(),
      },
    })
    guestLive.checkModels()
    await flush()
    expect(guestLive.activeProvider.value).toBe('local')

    const offlineLive = useLiveTranslation({
      workerFactory: () => worker,
      storage,
      isAuthenticated: () => true,
      isOnline: () => false,
      cloudflareClient: {
        getStatus: vi.fn(),
        transcribe: vi.fn(),
      },
    })
    offlineLive.checkModels()
    await flush()
    expect(offlineLive.activeProvider.value).toBe('local')
  })

  it('błąd 429 z Cloudflare wykonuje fallback na tryb lokalny z komunikatem', async () => {
    setActivePinia(createPinia())
    const worker = new FakeWorker()
    const storage = createMemoryStorage()
    storage.setItem(CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY, CLOUDFLARE_CONSENT_VERSION)
    const frameHolder: { send?: (samples: Float32Array) => void } = {}
    const capture: LiveCapture = {
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
    }

    const transcribe = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: 'rate_limit', message: 'Limit exceeded', status: 429 },
    })

    const live = useLiveTranslation({
      workerFactory: () => worker,
      createCapture: async (cb) => {
        frameHolder.send = cb
        return capture
      },
      storage,
      isAuthenticated: () => true,
      isOnline: () => true,
      cloudflareClient: {
        getStatus: vi.fn().mockResolvedValue({
          ok: true,
          data: {
            configured: true,
            enabled: true,
            chatModel: 'm',
            sttModel: 's',
            ocrModel: 'o',
          },
        }),
        transcribe,
      },
    })

    live.checkModels()
    await flush()
    worker.emit({ type: 'cache-status', ocrCached: false, mtCached: true, sttCached: true, ready: true })
    live.start()
    await flush()
    expect(live.status.value).toBe('listening')

    // Nakarmimy VAD głośnym sygnałem + ciszą kończącą, by wysłać 1 segment.
    const speech = new Float32Array(1024).fill(0.2)
    for (let i = 0; i < 10; i++) frameHolder.send?.(speech)
    const silence = new Float32Array(1024).fill(0)
    for (let i = 0; i < 12; i++) frameHolder.send?.(silence)
    await vi.waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(live.activeProvider.value).toBe('local'))
    expect(live.fallbackNotice.value).toContain('limit')
  })
})
