import { describe, expect, it, vi } from 'vitest'
import type { TranslatorWorkerRequest, TranslatorWorkerResponse } from '@ordynariat/shared'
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

describe('useLiveTranslation', () => {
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
    const { live, worker, emit } = createHarness()
    live.downloadModels()
    expect(worker.posted.at(-1)).toEqual({ type: 'download-live-models' })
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
})
