import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  OCR_MODEL_ID,
  TRANSLATION_MODEL_ID,
  TRANSLATOR_STORAGE_KEY,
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
  const translator = useLocalTranslator({ workerFactory, storage })
  return { worker, storage, workerFactory, translator }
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
    const { worker, storage, translator } = createHarness()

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
    const { worker, storage, translator } = createHarness()
    translator.downloadModels()
    worker.emit({ type: 'models-ready', downloadedAt: '2026-12-03T10:00:00.000Z' })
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
