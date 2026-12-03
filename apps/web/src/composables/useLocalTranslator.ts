import { computed, getCurrentScope, onScopeDispose, ref, type ComputedRef } from 'vue'
import {
  OCR_MODEL_ID,
  TRANSLATION_MODEL_ID,
  TRANSLATOR_STORAGE_KEY,
  normalizeOcrText,
  parseStoredModelsMeta,
  validateTranslatorFile,
  type TranslatorLangCode,
  type TranslatorWorkerRequest,
  type TranslatorWorkerResponse,
} from '@ordynariat/shared'

/**
 * Minimalny kontrakt Web Workera używany przez kompozycję.
 * Pozwala podstawić atrapę w testach bez zależności od środowiska przeglądarki.
 */
export interface WorkerLike {
  postMessage(message: TranslatorWorkerRequest, transfer?: Transferable[]): void
  terminate(): void
  onmessage: ((event: MessageEvent<TranslatorWorkerResponse>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
}

export type TranslatorStatus = 'idle' | 'checking' | 'downloading' | 'ready' | 'ocr' | 'translating' | 'error'

export interface UseLocalTranslatorOptions {
  workerFactory?: () => WorkerLike
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
}

const BUSY_STATUSES: TranslatorStatus[] = ['checking', 'downloading', 'ocr', 'translating']

const FILE_ERROR_MESSAGES: Record<'empty' | 'tooLarge' | 'unsupported', string> = {
  empty: 'Wybrany plik jest pusty.',
  tooLarge: 'Plik jest za duży (maksymalnie 25 MB).',
  unsupported: 'Nieobsługiwany format pliku. Wybierz zdjęcie, PDF lub plik tekstowy.',
}

const createDefaultWorker = (): WorkerLike =>
  new Worker(new URL('../features/translator/localTranslator.worker.ts', import.meta.url), {
    type: 'module',
  })

const resolveDefaultStorage = (): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null =>
  typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null

/**
 * Steruje lokalnym tłumaczeniem dokumentów ONNX (ADR-0056).
 *
 * Worker powstaje dopiero przy pierwszej akcji użytkownika — kompozycja nie
 * pobiera modeli ani nie sprawdza cache przy starcie aplikacji.
 */
export function useLocalTranslator(options: UseLocalTranslatorOptions = {}) {
  const workerFactory = options.workerFactory ?? createDefaultWorker
  const storage = options.storage !== undefined ? options.storage : resolveDefaultStorage()

  const storedMeta = parseStoredModelsMeta(storage?.getItem(TRANSLATOR_STORAGE_KEY) ?? null)

  const status = ref<TranslatorStatus>('idle')
  const modelsReady = ref(false)
  const ocrCached = ref(false)
  const mtCached = ref(false)
  const downloadStage = ref<'ocr' | 'mt' | null>(null)
  const downloadFile = ref('')
  const downloadProgress = ref(0)
  const translateProgress = ref<{ current: number; total: number }>({ current: 0, total: 0 })
  const extractedText = ref('')
  const translatedText = ref('')
  const pageCount = ref(0)
  const error = ref('')
  const errorCode = ref<'OFFLINE_NO_MODELS' | 'OCR_EMPTY' | 'RUNTIME_ERROR' | null>(null)
  const lastDownloadedAt = ref<string | null>(storedMeta?.downloadedAt ?? null)

  const isBusy: ComputedRef<boolean> = computed(() => BUSY_STATUSES.includes(status.value))

  let worker: WorkerLike | null = null

  const handleWorkerError = (): void => {
    error.value = 'Błąd lokalnego wątku tłumacza.'
    errorCode.value = 'RUNTIME_ERROR'
    status.value = 'error'
  }

  const handleMessage = (event: MessageEvent<TranslatorWorkerResponse>): void => {
    const msg = event.data

    switch (msg.type) {
      case 'cache-status':
        ocrCached.value = msg.ocrCached
        mtCached.value = msg.mtCached
        modelsReady.value = msg.ready
        status.value = msg.ready ? 'ready' : 'idle'
        // Cache pusty, ale localStorage może pamiętać stare pobranie — czyścimy ślad.
        if (!msg.ready && storage) {
          lastDownloadedAt.value = null
          storage.removeItem(TRANSLATOR_STORAGE_KEY)
        }
        break

      case 'download-progress':
        downloadStage.value = msg.stage
        downloadFile.value = msg.file
        downloadProgress.value = msg.overallProgress
        status.value = 'downloading'
        break

      case 'models-ready':
        modelsReady.value = true
        ocrCached.value = true
        mtCached.value = true
        downloadProgress.value = 100
        lastDownloadedAt.value = msg.downloadedAt
        status.value = 'ready'
        if (storage) {
          storage.setItem(
            TRANSLATOR_STORAGE_KEY,
            JSON.stringify({
              ocrModel: OCR_MODEL_ID,
              mtModel: TRANSLATION_MODEL_ID,
              downloadedAt: msg.downloadedAt,
            }),
          )
        }
        break

      case 'models-cleared':
        modelsReady.value = false
        ocrCached.value = false
        mtCached.value = false
        downloadProgress.value = 0
        downloadStage.value = null
        downloadFile.value = ''
        lastDownloadedAt.value = null
        status.value = 'idle'
        storage?.removeItem(TRANSLATOR_STORAGE_KEY)
        break

      case 'ocr-started':
        status.value = 'ocr'
        break

      case 'ocr-result':
        extractedText.value = msg.text
        pageCount.value = msg.pageCount
        status.value = 'translating'
        break

      case 'translate-progress':
        translateProgress.value = { current: msg.currentChunk, total: msg.totalChunks }
        translatedText.value = msg.partialText
        status.value = 'translating'
        break

      case 'translate-result':
        translatedText.value = msg.translatedText
        status.value = 'ready'
        break

      case 'error':
        error.value = msg.message
        errorCode.value = msg.code ?? 'RUNTIME_ERROR'
        if (msg.code === 'OFFLINE_NO_MODELS') {
          modelsReady.value = false
          ocrCached.value = false
          mtCached.value = false
        }
        status.value = 'error'
        break
    }
  }

  // Worker tworzymy leniwie: dopiero pierwsza akcja użytkownika.
  const ensureWorker = (): WorkerLike => {
    if (worker) return worker
    const created = workerFactory()
    created.onmessage = handleMessage
    created.onerror = handleWorkerError
    worker = created
    return created
  }

  const checkModels = (): void => {
    const active = ensureWorker()
    status.value = 'checking'
    active.postMessage({ type: 'check-cache' })
  }

  const downloadModels = (): void => {
    const active = ensureWorker()
    error.value = ''
    errorCode.value = null
    status.value = 'downloading'
    downloadProgress.value = 0
    downloadStage.value = 'ocr'
    active.postMessage({ type: 'download-models' })
  }

  const clearModels = (): void => {
    const active = ensureWorker()
    status.value = 'checking'
    active.postMessage({ type: 'clear-models' })
  }

  const translatePlainText = (
    text: string,
    sourceLang: TranslatorLangCode,
    targetLang: TranslatorLangCode,
  ): void => {
    const normalized = normalizeOcrText(text)
    if (!normalized) {
      error.value = 'Wpisz lub wczytaj tekst do przetłumaczenia.'
      errorCode.value = null
      status.value = 'error'
      return
    }

    extractedText.value = normalized
    translatedText.value = ''
    error.value = ''
    errorCode.value = null
    status.value = 'translating'
    ensureWorker().postMessage({
      type: 'translate-text',
      text: normalized,
      sourceLang,
      targetLang,
    })
  }

  const translateFile = async (
    file: File,
    sourceLang: TranslatorLangCode,
    targetLang: TranslatorLangCode,
  ): Promise<void> => {
    const validation = validateTranslatorFile(file)
    if (!validation.ok) {
      error.value = FILE_ERROR_MESSAGES[validation.reason]
      errorCode.value = null
      status.value = 'error'
      return
    }

    if (validation.kind === 'text') {
      translatePlainText(await file.text(), sourceLang, targetLang)
      return
    }

    const bytes = await file.arrayBuffer()
    error.value = ''
    errorCode.value = null
    translatedText.value = ''
    extractedText.value = ''
    translateProgress.value = { current: 0, total: 0 }
    status.value = 'ocr'
    ensureWorker().postMessage(
      { type: 'ocr-and-translate', bytes, kind: validation.kind, sourceLang, targetLang },
      [bytes],
    )
  }

  const resetResult = (): void => {
    extractedText.value = ''
    translatedText.value = ''
    error.value = ''
    errorCode.value = null
    translateProgress.value = { current: 0, total: 0 }
    pageCount.value = 0
    status.value = modelsReady.value ? 'ready' : 'idle'
  }

  const dispose = (): void => {
    worker?.terminate()
    worker = null
  }

  if (getCurrentScope()) onScopeDispose(dispose)

  return {
    status,
    modelsReady,
    ocrCached,
    mtCached,
    downloadStage,
    downloadFile,
    downloadProgress,
    translateProgress,
    extractedText,
    translatedText,
    pageCount,
    error,
    errorCode,
    lastDownloadedAt,
    isBusy,
    checkModels,
    downloadModels,
    clearModels,
    translateFile,
    translatePlainText,
    resetResult,
    dispose,
  }
}
