import { computed, getCurrentScope, onScopeDispose, ref, watch, type ComputedRef } from 'vue'
import {
  OCR_MODEL_ID,
  TRANSLATION_MODEL_ID,
  TRANSLATOR_STORAGE_KEY,
  VERIFIER_TOGGLE_STORAGE_KEY,
  normalizeOcrText,
  parseStoredModelsMeta,
  validateTranslatorFile,
  type OcrQualityLevel,
  type TranslatorErrorCode,
  type TranslatorLangCode,
  type TranslatorStage,
  type VerifiedSegment,
  type TranslatorWorkerRequest,
  type TranslatorWorkerResponse,
  type ModelDownloadKind,
} from '@ordynariat/shared'
import { useModelDownloadsStore, type ModelDownloadJob } from '@/stores/modelDownloads'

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

export type TranslatorStatus =
  'idle' | 'checking' | 'downloading' | 'ready' | 'ocr' | 'translating' | 'verifying' | 'error'

export interface UseLocalTranslatorOptions {
  workerFactory?: () => WorkerLike
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
}

const BUSY_STATUSES: TranslatorStatus[] = ['checking', 'downloading', 'ocr', 'translating', 'verifying']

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
 * Steruje lokalnym tłumaczeniem dokumentów ONNX (ADR-0059).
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
  const downloadStage = ref<'ocr' | 'mt' | 'verifier' | 'stt' | null>(null)
  const downloadFile = ref('')
  const downloadProgress = ref(0)
  const activeStage = ref<TranslatorStage | null>(null)
  const translateProgress = ref<{ current: number; total: number }>({ current: 0, total: 0 })
  const extractedText = ref('')
  const translatedText = ref('')
  const pageCount = ref(0)
  const error = ref('')
  const errorCode = ref<TranslatorErrorCode | null>(null)
  /** Ocena czytelności ostatniego OCR; `null` dla tekstu wpisanego ręcznie. */
  const ocrQuality = ref<OcrQualityLevel | null>(null)
  const lastDownloadedAt = ref<string | null>(storedMeta?.downloadedAt ?? null)

  // Weryfikator (ADR-0061): przełącznik domyślnie wyłączony, pamiętany lokalnie.
  const verifyEnabled = ref(storage?.getItem(VERIFIER_TOGGLE_STORAGE_KEY) === '1')
  const verifierReady = ref(false)
  const segments = ref<VerifiedSegment[]>([])
  const verifyProgress = ref<{ current: number; total: number }>({ current: 0, total: 0 })
  const verifyError = ref('')
  // Ustawiane przy starcie tłumaczenia: czy po wyniku przyjdzie etap weryfikacji.
  let awaitingVerification = false

  const isBusy: ComputedRef<boolean> = computed(() => BUSY_STATUSES.includes(status.value))

  let worker: WorkerLike | null = null

  const handleWorkerError = (): void => {
    error.value = 'Błąd lokalnego wątku tłumacza.'
    errorCode.value = 'RUNTIME_ERROR'
    status.value = 'error'
  }

  const applyMessage = (msg: TranslatorWorkerResponse): void => {
    switch (msg.type) {
      case 'cache-status':
        ocrCached.value = msg.ocrCached
        mtCached.value = msg.mtCached
        modelsReady.value = msg.ready
        verifierReady.value = msg.verifierCached === true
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
        verifierReady.value = false
        status.value = 'idle'
        storage?.removeItem(TRANSLATOR_STORAGE_KEY)
        break

      case 'verifier-ready':
        verifierReady.value = true
        downloadStage.value = null
        downloadFile.value = ''
        status.value = modelsReady.value ? 'ready' : 'idle'
        break

      case 'verifier-cleared':
        verifierReady.value = false
        status.value = modelsReady.value ? 'ready' : 'idle'
        break

      case 'verify-progress':
        activeStage.value = 'verifying'
        verifyProgress.value = { current: msg.current, total: msg.total }
        status.value = 'verifying'
        break

      case 'verify-result':
        segments.value = msg.segments
        awaitingVerification = false
        activeStage.value = null
        status.value = 'ready'
        break

      case 'verify-error':
        verifyError.value = msg.message
        if (msg.verifierUsable === false) verifierReady.value = false
        awaitingVerification = false
        activeStage.value = null
        status.value = 'ready'
        break

      case 'translator-stage':
        activeStage.value = msg.stage
        if (msg.stage === 'loading-ocr' || msg.stage === 'ocr') status.value = 'ocr'
        else if (msg.stage === 'loading-mt' || msg.stage === 'translating') status.value = 'translating'
        else status.value = 'verifying'
        break

      case 'ocr-started':
        activeStage.value = 'ocr'
        status.value = 'ocr'
        break

      case 'ocr-result':
        extractedText.value = msg.text
        pageCount.value = msg.pageCount
        ocrQuality.value = msg.quality ?? null
        activeStage.value = 'translating'
        status.value = 'translating'
        break

      case 'translate-progress':
        activeStage.value = 'translating'
        translateProgress.value = { current: msg.currentChunk, total: msg.totalChunks }
        translatedText.value = msg.partialText
        status.value = 'translating'
        break

      case 'translate-result':
        translatedText.value = msg.translatedText
        activeStage.value = awaitingVerification ? 'loading-verifier' : null
        status.value = awaitingVerification ? 'verifying' : 'ready'
        break

      case 'error':
        error.value = msg.message
        errorCode.value = msg.code ?? 'RUNTIME_ERROR'
        if (msg.code === 'OFFLINE_NO_MODELS') {
          modelsReady.value = false
          ocrCached.value = false
          mtCached.value = false
        }
        awaitingVerification = false
        activeStage.value = null
        status.value = 'error'
        break
    }
  }

  const handleMessage = (event: MessageEvent<TranslatorWorkerResponse>): void => applyMessage(event.data)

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
    error.value = ''
    errorCode.value = null
    downloads.start('translator')
  }

  const clearModels = (): void => {
    const active = ensureWorker()
    status.value = 'checking'
    active.postMessage({ type: 'clear-models' })
  }

  const setVerifyEnabled = (enabled: boolean): void => {
    verifyEnabled.value = enabled
    storage?.setItem(VERIFIER_TOGGLE_STORAGE_KEY, enabled ? '1' : '0')
  }

  const downloadVerifier = (): void => {
    verifyError.value = ''
    error.value = ''
    errorCode.value = null
    downloads.start('verifier')
  }

  // Pobieranie żyje w store (ADR-0073): kompozycja tylko odzwierciedla jego stan,
  // reagując na przejścia (nie na stan zastany przy montowaniu widoku).
  const downloads = useModelDownloadsStore()
  const followDownload = (kind: ModelDownloadKind, onDone: (job: ModelDownloadJob) => void): void => {
    watch(
      () => ({ ...downloads.jobs[kind] }),
      (job, prev) => {
        if (job.state === 'downloading') {
          status.value = 'downloading'
          downloadStage.value = kind === 'verifier' ? 'verifier' : job.stage
          downloadFile.value = job.file
          downloadProgress.value = job.progress
          return
        }
        if (!prev || prev.state === job.state) return
        downloadStage.value = null
        downloadFile.value = ''
        if (job.state === 'done') onDone(job)
        else if (job.state === 'idle') checkModels()
        else status.value = modelsReady.value ? 'ready' : 'idle'
      },
      { immediate: true, flush: 'sync' },
    )
  }
  followDownload('translator', (job) =>
    applyMessage({ type: 'models-ready', downloadedAt: job.downloadedAt ?? new Date().toISOString() }),
  )
  followDownload('verifier', () => applyMessage({ type: 'verifier-ready' }))

  const clearVerifier = (): void => {
    const active = ensureWorker()
    error.value = ''
    errorCode.value = null
    status.value = 'checking'
    active.postMessage({ type: 'clear-verifier' })
  }

  /** Flaga `verify` tylko przy włączonym przełączniku i pobranym modelu — inaczej żądanie jak dotąd. */
  const startRun = (): { verify?: true } => {
    ocrQuality.value = null
    segments.value = []
    verifyError.value = ''
    verifyProgress.value = { current: 0, total: 0 }
    awaitingVerification = verifyEnabled.value && verifierReady.value
    return awaitingVerification ? { verify: true } : {}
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
    activeStage.value = 'loading-mt'
    status.value = 'translating'
    ensureWorker().postMessage({
      type: 'translate-text',
      text: normalized,
      sourceLang,
      targetLang,
      ...startRun(),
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
    activeStage.value = 'loading-ocr'
    status.value = 'ocr'
    ensureWorker().postMessage(
      { type: 'ocr-and-translate', bytes, kind: validation.kind, sourceLang, targetLang, ...startRun() },
      [bytes],
    )
  }

  const resetResult = (): void => {
    ocrQuality.value = null
    extractedText.value = ''
    translatedText.value = ''
    error.value = ''
    errorCode.value = null
    translateProgress.value = { current: 0, total: 0 }
    pageCount.value = 0
    segments.value = []
    verifyError.value = ''
    activeStage.value = null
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
    activeStage,
    translateProgress,
    extractedText,
    translatedText,
    pageCount,
    error,
    errorCode,
    ocrQuality,
    lastDownloadedAt,
    verifyEnabled,
    verifierReady,
    segments,
    verifyProgress,
    verifyError,
    isBusy,
    checkModels,
    downloadModels,
    clearModels,
    setVerifyEnabled,
    downloadVerifier,
    clearVerifier,
    translateFile,
    translatePlainText,
    resetResult,
    dispose,
  }
}
