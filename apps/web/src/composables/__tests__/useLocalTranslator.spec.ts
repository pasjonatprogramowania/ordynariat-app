import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useModelDownloadsStore } from '@/stores/modelDownloads'
import {
  CLOUDFLARE_CONSENT_VERSION,
  CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY,
  OCR_MODEL_ID,
  TRANSLATION_MODEL_ID,
  TRANSLATOR_STORAGE_KEY,
  VERIFIER_TOGGLE_STORAGE_KEY,
  type TranslatorWorkerRequest,
  type TranslatorWorkerResponse,
} from '@ordynariat/shared'
import { useLocalTranslator, type WorkerLike } from '../useLocalTranslator'

/** Atrapa Workera: zapisuje żądania i pozwala wstrzyknąć odpowiedzi. */
class FakeWorker implements WorkerLike {
  readonly posted: Array<{ message: TranslatorWorkerRequest; transfer?: Transferable[] }> = []
  onmessage: ((event: MessageEvent<TranslatorWorkerResponse>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  terminated = false

  postMessage(message: TranslatorWorkerRequest, transfer?: Transferable[]): void {
    this.posted.push({ message, transfer })
  }

  terminate(): void {
    this.terminated = true
  }

  emit(message: TranslatorWorkerResponse): void {
    this.onmessage?.(new MessageEvent('message', { data: message }))
  }
}

/** Magazyn w pamięci zamiast localStorage. */
class MemoryStorage implements Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  private readonly data = new Map<string, string>()

  getItem(key: string): string | null {
    return this.data.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value)
  }

  removeItem(key: string): void {
    this.data.delete(key)
  }
}

function createHarness() {
  const worker = new FakeWorker()
  const storage = new MemoryStorage()
  const workerFactory = vi.fn(() => worker)
  // Pobieranie idzie przez store z osobnym workerem (ADR-0073).
  const downloadWorker = new FakeWorker()
  setActivePinia(createPinia())
  useModelDownloadsStore().setWorkerFactory(() => downloadWorker)
  const translator = useLocalTranslator({ workerFactory, storage })
  return { worker, downloadWorker, storage, workerFactory, translator }
}

describe('useLocalTranslator', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('nie tworzy workera ani nie pobiera modeli przy inicjalizacji', () => {
    const { worker, workerFactory, translator } = createHarness()

    expect(workerFactory).not.toHaveBeenCalled()
    expect(worker.posted).toEqual([])
    expect(translator.status.value).toBe('idle')
    expect(translator.modelsReady.value).toBe(false)
  })

  it('checkModels wysyła check-cache i ustawia stan gotowości z odpowiedzi', () => {
    const { worker, workerFactory, translator } = createHarness()

    translator.checkModels()

    expect(workerFactory).toHaveBeenCalledTimes(1)
    expect(worker.posted.map((entry) => entry.message)).toEqual([{ type: 'check-cache' }])
    expect(translator.status.value).toBe('checking')

    worker.emit({ type: 'cache-status', ocrCached: true, mtCached: false, ready: false })

    expect(translator.ocrCached.value).toBe(true)
    expect(translator.mtCached.value).toBe(false)
    expect(translator.modelsReady.value).toBe(false)
    expect(translator.status.value).toBe('idle')
  })

  it('downloadModels raportuje postęp i zapisuje metadane w storage po pobraniu', () => {
    const { downloadWorker: worker, storage, translator } = createHarness()

    translator.downloadModels()

    expect(worker.posted.map((entry) => entry.message)).toEqual([{ type: 'download-models' }])
    expect(translator.status.value).toBe('downloading')

    worker.emit({
      type: 'download-progress',
      stage: 'ocr',
      file: 'model.onnx',
      fileProgress: 50,
      overallProgress: 25,
    })

    expect(translator.downloadStage.value).toBe('ocr')
    expect(translator.downloadFile.value).toBe('model.onnx')
    expect(translator.downloadProgress.value).toBe(25)

    worker.emit({ type: 'models-ready', downloadedAt: '2026-12-03T10:00:00.000Z' })

    expect(translator.modelsReady.value).toBe(true)
    expect(translator.status.value).toBe('ready')
    expect(translator.downloadProgress.value).toBe(100)
    expect(storage.getItem(TRANSLATOR_STORAGE_KEY)).toBe(
      JSON.stringify({
        ocrModel: OCR_MODEL_ID,
        mtModel: TRANSLATION_MODEL_ID,
        downloadedAt: '2026-12-03T10:00:00.000Z',
      }),
    )
  })

  it('translateFile dla zdjęcia przechodzi przez OCR i tłumaczenie', async () => {
    const { worker, translator } = createHarness()
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'zdjecie.png', {
      type: 'image/png',
    })

    await translator.translateFile(file, 'fr', 'pl')

    const posted = worker.posted[0]
    expect(posted?.message).toMatchObject({
      type: 'ocr-and-translate',
      kind: 'image',
      sourceLang: 'fr',
      targetLang: 'pl',
    })
    expect(posted?.transfer).toHaveLength(1)
    expect(translator.status.value).toBe('ocr')

    worker.emit({ type: 'ocr-started' })
    expect(translator.status.value).toBe('ocr')

    worker.emit({ type: 'ocr-result', text: 'Bonjour le monde', pageCount: 1 })
    expect(translator.extractedText.value).toBe('Bonjour le monde')
    expect(translator.translateProgress.value).toEqual({ current: 0, total: 0 })
    expect(translator.status.value).toBe('translating')

    worker.emit({
      type: 'translate-progress',
      currentChunk: 1,
      totalChunks: 3,
      partialText: 'Witaj',
    })
    expect(translator.translateProgress.value).toEqual({ current: 1, total: 3 })
    expect(translator.translatedText.value).toBe('Witaj')

    worker.emit({ type: 'translate-result', translatedText: 'Witaj, świecie' })
    expect(translator.translatedText.value).toBe('Witaj, świecie')
    expect(translator.status.value).toBe('ready')
  })

  it('translateFile dla pliku tekstowego wysyła translate-text bez OCR', async () => {
    const { worker, translator } = createHarness()
    const file = new File(['Bonjour le monde'], 'notatka.txt', { type: 'text/plain' })

    await translator.translateFile(file, 'fr', 'pl')

    expect(worker.posted.map((entry) => entry.message)).toEqual([
      {
        type: 'translate-text',
        text: 'Bonjour le monde',
        sourceLang: 'fr',
        targetLang: 'pl',
      },
    ])
    expect(translator.extractedText.value).toBe('Bonjour le monde')
    expect(translator.translatedText.value).toBe('')
    expect(translator.status.value).toBe('translating')
  })

  it('translateFile odrzuca nieobsługiwany i pusty plik bez tworzenia workera', async () => {
    const { worker, workerFactory, translator } = createHarness()

    await translator.translateFile(
      new File(['x'], 'wirus.exe', { type: 'application/x-msdownload' }),
      'fr',
      'pl',
    )

    expect(translator.status.value).toBe('error')
    expect(translator.error.value).toContain('Nieobsługiwany format')

    await translator.translateFile(new File([], 'pusty.jpg', { type: 'image/jpeg' }), 'fr', 'pl')

    expect(translator.status.value).toBe('error')
    expect(translator.error.value).toContain('pusty')
    expect(workerFactory).not.toHaveBeenCalled()
    expect(worker.posted).toEqual([])
  })

  it('clearModels czyści cache, postęp i wpis w storage', () => {
    const { worker, downloadWorker, storage, translator } = createHarness()
    translator.downloadModels()
    downloadWorker.emit({ type: 'models-ready', downloadedAt: '2026-12-03T10:00:00.000Z' })
    expect(storage.getItem(TRANSLATOR_STORAGE_KEY)).not.toBeNull()

    translator.clearModels()

    const lastMessage = worker.posted.at(-1)?.message
    expect(lastMessage).toEqual({ type: 'clear-models' })
    expect(translator.status.value).toBe('checking')

    worker.emit({ type: 'models-cleared' })

    expect(translator.modelsReady.value).toBe(false)
    expect(translator.ocrCached.value).toBe(false)
    expect(translator.mtCached.value).toBe(false)
    expect(translator.downloadProgress.value).toBe(0)
    expect(translator.downloadStage.value).toBeNull()
    expect(translator.lastDownloadedAt.value).toBeNull()
    expect(translator.status.value).toBe('idle')
    expect(storage.getItem(TRANSLATOR_STORAGE_KEY)).toBeNull()
  })

  it('błąd OFFLINE_NO_MODELS trafia do error, errorCode i resetuje stan gotowości modeli', () => {
    const { worker, translator } = createHarness()

    translator.checkModels()
    worker.emit({ type: 'cache-status', ocrCached: true, mtCached: true, ready: true })
    expect(translator.modelsReady.value).toBe(true)

    worker.emit({
      type: 'error',
      message: 'Pobierz modele, aby tłumaczyć offline.',
      code: 'OFFLINE_NO_MODELS',
    })

    expect(translator.status.value).toBe('error')
    expect(translator.error.value).toBe('Pobierz modele, aby tłumaczyć offline.')
    expect(translator.errorCode.value).toBe('OFFLINE_NO_MODELS')
    expect(translator.modelsReady.value).toBe(false)
    expect(translator.ocrCached.value).toBe(false)
    expect(translator.mtCached.value).toBe(false)
  })
})

describe('useLocalTranslator — opcjonalny weryfikator (ADR-0061)', () => {
  const readyWith = (verifierCached: boolean) => {
    const harness = createHarness()
    harness.translator.checkModels()
    harness.worker.emit({
      type: 'cache-status',
      ocrCached: true,
      mtCached: true,
      ready: true,
      verifierCached,
    })
    return harness
  }
  const lastMessage = (worker: FakeWorker) => worker.posted.at(-1)?.message

  it('przełącznik domyślnie wyłączony, a zmiana zapisuje się w storage', () => {
    const { storage, translator } = createHarness()
    expect(translator.verifyEnabled.value).toBe(false)

    translator.setVerifyEnabled(true)
    expect(storage.getItem(VERIFIER_TOGGLE_STORAGE_KEY)).toBe('1')

    const reopened = useLocalTranslator({ workerFactory: () => new FakeWorker(), storage })
    expect(reopened.verifyEnabled.value).toBe(true)
  })

  it('regresja: wyłączony przełącznik → translate-text bez flagi verify, mimo pobranego modelu', () => {
    const { worker, translator } = readyWith(true)
    expect(translator.verifierReady.value).toBe(true)

    translator.translatePlainText('Bonjour', 'fr', 'pl')

    expect(lastMessage(worker)).toEqual({
      type: 'translate-text',
      text: 'Bonjour',
      sourceLang: 'fr',
      targetLang: 'pl',
    })
    worker.emit({ type: 'translate-result', translatedText: 'Dzień dobry' })
    expect(translator.status.value).toBe('ready')
  })

  it('włączony przełącznik bez pobranego modelu → brak flagi verify', () => {
    const { worker, translator } = readyWith(false)
    translator.setVerifyEnabled(true)

    translator.translatePlainText('Bonjour', 'fr', 'pl')

    expect(lastMessage(worker)).not.toHaveProperty('verify')
  })

  it('włączony i pobrany → verify w żądaniu, status verifying, potem segmenty', () => {
    const { worker, translator } = readyWith(true)
    translator.setVerifyEnabled(true)

    translator.translatePlainText('Bonjour', 'fr', 'pl')
    expect(lastMessage(worker)).toMatchObject({ type: 'translate-text', verify: true })

    worker.emit({ type: 'translate-result', translatedText: 'Dzień dobry' })
    expect(translator.translatedText.value).toBe('Dzień dobry')
    expect(translator.status.value).toBe('verifying')
    expect(translator.isBusy.value).toBe(true)

    worker.emit({ type: 'verify-progress', current: 1, total: 2 })
    expect(translator.verifyProgress.value).toEqual({ current: 1, total: 2 })

    const segments = [
      { source: 'Bonjour', translation: 'Dzień dobry', status: 'ok' as const },
      { source: 'à 10h', translation: 'o 10', status: 'suspect' as const, suggestion: 'o 10:00' },
    ]
    worker.emit({ type: 'verify-result', segments })
    expect(translator.segments.value).toEqual(segments)
    expect(translator.status.value).toBe('ready')
  })

  it('verify-error zostawia tłumaczenie i pokazuje osobny komunikat', () => {
    const { worker, translator } = readyWith(true)
    translator.setVerifyEnabled(true)
    translator.translatePlainText('Bonjour', 'fr', 'pl')
    worker.emit({ type: 'translate-result', translatedText: 'Dzień dobry' })

    worker.emit({ type: 'verify-error', message: 'Model sprawdzający niedostępny.' })

    expect(translator.translatedText.value).toBe('Dzień dobry')
    expect(translator.verifyError.value).toBe('Model sprawdzający niedostępny.')
    expect(translator.error.value).toBe('')
    expect(translator.status.value).toBe('ready')
  })

  it('nowe tłumaczenie czyści poprzednie segmenty i błąd weryfikacji', () => {
    const { worker, translator } = readyWith(true)
    translator.setVerifyEnabled(true)
    translator.translatePlainText('Bonjour', 'fr', 'pl')
    worker.emit({ type: 'verify-result', segments: [{ source: 'a', translation: 'b', status: 'unchecked' }] })
    worker.emit({ type: 'verify-error', message: 'x' })

    translator.translatePlainText('Merci', 'fr', 'pl')

    expect(translator.segments.value).toEqual([])
    expect(translator.verifyError.value).toBe('')
  })

  it('downloadVerifier i clearVerifier czyszczą stary błąd (review r1)', () => {
    const { worker, translator } = createHarness()
    translator.translatePlainText('Bonjour', 'fr', 'pl')
    worker.emit({ type: 'error', code: 'OCR_UNCLEAR', message: 'Tekst jest nieczytelny.' })
    expect(translator.errorCode.value).toBe('OCR_UNCLEAR')

    translator.downloadVerifier()
    expect(translator.error.value).toBe('')
    expect(translator.errorCode.value).toBeNull()

    worker.emit({ type: 'error', code: 'RUNTIME_ERROR', message: 'Błąd.' })
    translator.clearVerifier()
    expect(translator.error.value).toBe('')
    expect(translator.errorCode.value).toBeNull()
  })

  it('verify-error z verifierUsable=false chowa gotowość weryfikatora (pokaż przycisk pobrania)', () => {
    const { worker, translator } = createHarness()
    translator.checkModels()
    worker.emit({ type: 'cache-status', ocrCached: true, mtCached: true, ready: true, verifierCached: true })
    expect(translator.verifierReady.value).toBe(true)

    worker.emit({ type: 'verify-error', message: 'Nie udało się uruchomić.', verifierUsable: false })
    expect(translator.verifierReady.value).toBe(false)
    expect(translator.verifyError.value).toBe('Nie udało się uruchomić.')
  })

  it('downloadVerifier: postęp etapu verifier, potem gotowość', () => {
    const { downloadWorker: worker, translator } = readyWith(false)

    translator.downloadVerifier()
    expect(lastMessage(worker)).toEqual({ type: 'download-verifier' })
    expect(translator.status.value).toBe('downloading')
    expect(translator.downloadStage.value).toBe('verifier')

    worker.emit({
      type: 'download-progress',
      stage: 'verifier',
      file: 'model_q4f16.onnx',
      fileProgress: 50,
      overallProgress: 40,
    })
    expect(translator.downloadProgress.value).toBe(40)
    expect(translator.modelsReady.value).toBe(true)

    worker.emit({ type: 'verifier-ready' })
    expect(translator.verifierReady.value).toBe(true)
    expect(translator.downloadStage.value).toBeNull()
    expect(translator.status.value).toBe('ready')
  })

  it('clearVerifier i clearModels zerują gotowość weryfikatora', () => {
    const { worker, translator } = readyWith(true)

    translator.clearVerifier()
    expect(lastMessage(worker)).toEqual({ type: 'clear-verifier' })
    worker.emit({ type: 'verifier-cleared' })
    expect(translator.verifierReady.value).toBe(false)
    expect(translator.modelsReady.value).toBe(true)
    expect(translator.status.value).toBe('ready')

    worker.emit({ type: 'cache-status', ocrCached: true, mtCached: true, ready: true, verifierCached: true })
    worker.emit({ type: 'models-cleared' })
    expect(translator.verifierReady.value).toBe(false)
  })
})

describe('useLocalTranslator — niewyraźny OCR', () => {
  const ocrHarness = async () => {
    const harness = createHarness()
    const image = new File([new Uint8Array([1, 2, 3])], 'kartka.png', { type: 'image/png' })
    await harness.translator.translateFile(image, 'fr', 'pl')
    harness.worker.emit({ type: 'ocr-started' })
    return harness
  }

  it('zapamiętuje ocenę czytelności z ocr-result', async () => {
    const { worker, translator } = await ocrHarness()
    expect(translator.ocrQuality.value).toBeNull()

    worker.emit({ type: 'ocr-result', text: 'Lq rnfssq', pageCount: 1, quality: 'poor' })

    expect(translator.ocrQuality.value).toBe('poor')
    expect(translator.status.value).toBe('translating')
  })

  it('OCR_UNCLEAR: błąd z kodem, tekst OCR zostaje do ręcznej poprawki', async () => {
    const { worker, translator } = await ocrHarness()
    worker.emit({ type: 'ocr-result', text: 'Lq rnfssq 1nt3rn4t', pageCount: 1, quality: 'unreadable' })
    worker.emit({ type: 'error', code: 'OCR_UNCLEAR', message: 'Tekst jest nieczytelny.' })

    expect(translator.errorCode.value).toBe('OCR_UNCLEAR')
    expect(translator.extractedText.value).toBe('Lq rnfssq 1nt3rn4t')
    expect(translator.modelsReady.value).toBe(false)
    expect(translator.status.value).toBe('error')
  })

  it('nowe tłumaczenie i reset czyszczą ocenę OCR', async () => {
    const { worker, translator } = await ocrHarness()
    worker.emit({ type: 'ocr-result', text: 'abc', pageCount: 1, quality: 'poor' })

    translator.translatePlainText('Bonjour', 'fr', 'pl')
    expect(translator.ocrQuality.value).toBeNull()

    worker.emit({ type: 'ocr-result', text: 'abc', pageCount: 1, quality: 'poor' })
    translator.resetResult()
    expect(translator.ocrQuality.value).toBeNull()
  })

  it('śledzi bieżący etap (activeStage) od wczytania OCR przez tłumaczenie i sprawdzanie', async () => {
    const { worker, translator } = createHarness()
    expect(translator.activeStage.value).toBeNull()

    const image = new File([new Uint8Array([1, 2, 3])], 'kartka.png', { type: 'image/png' })
    await translator.translateFile(image, 'fr', 'pl')
    expect(translator.activeStage.value).toBe('loading-ocr')

    worker.emit({ type: 'translator-stage', stage: 'ocr' })
    expect(translator.activeStage.value).toBe('ocr')
    worker.emit({ type: 'ocr-result', text: 'Bonjour', pageCount: 1, quality: 'good' })
    expect(translator.activeStage.value).toBe('translating')

    worker.emit({ type: 'translator-stage', stage: 'loading-mt' })
    expect(translator.activeStage.value).toBe('loading-mt')

    worker.emit({ type: 'translate-progress', currentChunk: 1, totalChunks: 1, partialText: 'Cześć' })
    expect(translator.activeStage.value).toBe('translating')

    worker.emit({ type: 'translate-result', translatedText: 'Cześć' })
    expect(translator.activeStage.value).toBeNull()
  })
})

describe('useLocalTranslator — Cloudflare AI i fallback (#481, #486)', () => {
  it('dla zalogowanego online ustawia Cloudflare domyślnie, a bez zgody nie wysyła żądania', async () => {
    const worker = new FakeWorker()
    const storage = new MemoryStorage()
    setActivePinia(createPinia())
    const ocr = vi.fn()
    const translator = useLocalTranslator({
      workerFactory: () => worker,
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
        ocr,
      },
    })

    translator.checkModels()
    await vi.waitFor(() => expect(translator.activeProvider.value).toBe('cloudflare'))

    translator.translatePlainText('Bonjour', 'fr', 'pl')
    expect(translator.status.value).toBe('error')
    expect(ocr).not.toHaveBeenCalled()
  })

  it('po zgodzie tłumaczy przez Cloudflare i przy 429 wykonuje fallback na lokalny worker', async () => {
    const worker = new FakeWorker()
    const storage = new MemoryStorage()
    storage.setItem(CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY, CLOUDFLARE_CONSENT_VERSION)
    setActivePinia(createPinia())

    const ocr = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        data: { extractedText: 'Bonjour', translatedText: 'Dzień dobry' },
      })
      .mockResolvedValueOnce({
        ok: false,
        error: { code: 'rate_limit', message: 'Limit', status: 429 },
      })

    const translator = useLocalTranslator({
      workerFactory: () => worker,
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
        ocr,
      },
    })

    translator.checkModels()
    worker.emit({ type: 'cache-status', ocrCached: true, mtCached: true, ready: true })
    await vi.waitFor(() => expect(translator.activeProvider.value).toBe('cloudflare'))

    translator.translatePlainText('Bonjour', 'fr', 'pl')
    await vi.waitFor(() => expect(translator.translatedText.value).toBe('Dzień dobry'))

    translator.translatePlainText('Merci', 'fr', 'pl')
    await vi.waitFor(() => expect(translator.activeProvider.value).toBe('local'))
    expect(translator.fallbackNotice.value).toContain('limit')
    expect(worker.posted.at(-1)?.message).toMatchObject({ type: 'translate-text', text: 'Merci' })
  })
})
