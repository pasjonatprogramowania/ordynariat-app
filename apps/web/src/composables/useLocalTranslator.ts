import { computed, getCurrentScope, onScopeDispose, ref, watch, type ComputedRef } from 'vue'
import { getActivePinia } from 'pinia'
import {
  CLOUDFLARE_CONSENT_VERSION,
  CLOUDFLARE_TRANSCRIPTION_CONSENT_KEY,
  DEFAULT_LOCAL_MT_MODEL,
  DEFAULT_LOCAL_OCR_MODEL,
  OCR_MODEL_ID,
  TRANSLATION_MODEL_ID,
  TRANSLATOR_PROVIDER_STORAGE_KEY,
  TRANSLATOR_STORAGE_KEY,
  VERIFIER_TOGGLE_STORAGE_KEY,
  fallbackMtModelKey,
  fallbackOcrModelKey,
  localMtModel,
  localOcrModel,
  normalizeOcrText,
  parseStoredModelsMeta,
  resolveTranscriptionProvider,
  validateTranslatorFile,
  type AiExecutionProvider,
  type LocalMtModelKey,
  type LocalOcrModelKey,
  type OcrQualityLevel,
  type TranslatorErrorCode,
  type TranslatorLangCode,
  type TranslatorStage,
  type VerifiedSegment,
  type TranslatorWorkerRequest,
  type TranslatorWorkerResponse,
  type ModelDownloadKind,
} from '@ordynariat/shared'
import type { CloudflareAiRepository } from '@ordynariat/api-client'
import { useModelDownloadsStore, type ModelDownloadJob } from '@/stores/modelDownloads'
import { sessionClient, useSessionStore } from '@/stores/session'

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
  cloudflareClient?: Pick<CloudflareAiRepository, 'getStatus' | 'ocr'>
  isAuthenticated?: () => boolean
  isOnline?: () => boolean
  fileToBase64?: (file: File) => Promise<string>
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

async function encodeImageFileAsBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  const mime = file.type && file.type.startsWith('image/') ? file.type : 'image/jpeg'
  return `data:${mime};base64,${btoa(binary)}`
}

/**
 * Steruje tłumaczeniem dokumentów (ADR-0059, ADR-0080):
 * lokalny worker ONNX oraz opcjonalnie/domyślnie dla zalogowanych online proxy Cloudflare Workers AI.
 *
 * Worker powstaje dopiero przy pierwszej akcji użytkownika — kompozycja nie
 * pobiera modeli ani nie sprawdza cache przy starcie aplikacji.
 */
export function useLocalTranslator(options: UseLocalTranslatorOptions = {}) {
  const workerFactory = options.workerFactory ?? createDefaultWorker
  const storage = options.storage !== undefined ? options.storage : resolveDefaultStorage()
  const session = getActivePinia() ? useSessionStore() : null

  const checkOnline = (): boolean =>
    options.isOnline
      ? options.isOnline()
      : typeof navigator === 'undefined'
        ? true
        : navigator.onLine !== false
  const checkAuth = (): boolean =>
    options.isAuthenticated ? options.isAuthenticated() : Boolean(session?.isAuthenticated)

  const readProviderPref = (): AiExecutionProvider => {
    const saved = storage?.getItem(TRANSLATOR_PROVIDER_STORAGE_KEY)
    return saved === 'cloudflare' || saved === 'local' || saved === 'auto' ? saved : 'auto'
  }
  const OCR_KEY_STORAGE = 'ordynariat:local-translator:ocr-model-v1'
  const MT_KEY_STORAGE = 'ordynariat:local-translator:mt-model-v1'
  const readOcrModelKey = (): LocalOcrModelKey => {
    const saved = storage?.getItem(OCR_KEY_STORAGE)
    return saved === 'large' || saved === 'largePlus' || saved === 'standard'
      ? saved
      : DEFAULT_LOCAL_OCR_MODEL
  }
  const readMtModelKey = (): LocalMtModelKey => {
    const saved = storage?.getItem(MT_KEY_STORAGE)
    return saved === 'large' || saved === 'largePlus' || saved === 'standard' ? saved : DEFAULT_LOCAL_MT_MODEL
  }
  const ocrModelKey = ref<LocalOcrModelKey>(readOcrModelKey())
  const mtModelKey = ref<LocalMtModelKey>(readMtModelKey())
  const selectedOcrModel = computed(() => localOcrModel(ocrModelKey.value))
  const selectedMtModel = computed(() => localMtModel(mtModelKey.value))

  let cfRepoPromise: Promise<Pick<CloudflareAiRepository, 'getStatus' | 'ocr'>> | null = null
  const getCloudflareClient = (): Promise<Pick<CloudflareAiRepository, 'getStatus' | 'ocr'>> => {
    if (options.cloudflareClient) return Promise.resolve(options.cloudflareClient)
    cfRepoPromise ??= import('@ordynariat/api-client').then(
      (m) => new m.CloudflareAiRepository(sessionClient),
    )
    return cfRepoPromise
  }

  const storedMeta = parseStoredModelsMeta(storage?.getItem(TRANSLATOR_STORAGE_KEY) ?? null)

  const status = ref<TranslatorStatus>('idle')
  const modelsReady = ref(false)
  const ocrCached = ref(false)
  const mtCached = ref(false)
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
  const fallbackNotice = ref('')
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
              ocrModel: selectedOcrModel.value.repo || OCR_MODEL_ID,
              mtModel: selectedMtModel.value.repo || TRANSLATION_MODEL_ID,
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
        } else if (msg.code === 'OOM_FALLBACK') {
          ocrModelKey.value = fallbackOcrModelKey(ocrModelKey.value)
          mtModelKey.value = fallbackMtModelKey(mtModelKey.value)
          storage?.setItem(OCR_KEY_STORAGE, ocrModelKey.value)
          storage?.setItem(MT_KEY_STORAGE, mtModelKey.value)
          fallbackNotice.value = msg.message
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

  const handleOnlineChange = (): void => {
    void refreshCloudflareStatus()
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnlineChange)
    window.addEventListener('offline', handleOnlineChange)
  }

  const setProviderPreference = (pref: AiExecutionProvider): void => {
    providerPreference.value = pref
    storage?.setItem(TRANSLATOR_PROVIDER_STORAGE_KEY, pref)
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

  const checkModels = (): void => {
    const active = ensureWorker()
    status.value = 'checking'
    active.postMessage({
      type: 'check-cache',
      ...(ocrModelKey.value === 'standard' ? {} : { ocrModel: ocrModelKey.value }),
      ...(mtModelKey.value === 'standard' ? {} : { mtModel: mtModelKey.value }),
    })
    void refreshCloudflareStatus()
  }

  const setOcrModelKey = (next: LocalOcrModelKey): void => {
    ocrModelKey.value = next
    storage?.setItem(OCR_KEY_STORAGE, next)
    checkModels()
  }

  const setMtModelKey = (next: LocalMtModelKey): void => {
    mtModelKey.value = next
    storage?.setItem(MT_KEY_STORAGE, next)
    checkModels()
  }

  const downloadModels = (): void => {
    error.value = ''
    errorCode.value = null
    if (ocrModelKey.value === 'standard' && mtModelKey.value === 'standard') {
      downloads.start('translator')
    } else {
      downloads.start('translator', { ocrModel: ocrModelKey.value, mtModel: mtModelKey.value })
    }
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

  const translatePlainTextLocal = (
    normalized: string,
    sourceLang: TranslatorLangCode,
    targetLang: TranslatorLangCode,
  ): void => {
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
      ...(mtModelKey.value === 'standard' ? {} : { mtModel: mtModelKey.value }),
      ...startRun(),
    })
  }

  const handleCloudFallbackText = (
    reason: string,
    normalized: string,
    sourceLang: TranslatorLangCode,
    targetLang: TranslatorLangCode,
  ): void => {
    providerPreference.value = 'local'
    storage?.setItem(TRANSLATOR_PROVIDER_STORAGE_KEY, 'local')
    fallbackNotice.value = reason
    if (modelsReady.value) {
      translatePlainTextLocal(normalized, sourceLang, targetLang)
      return
    }
    status.value = 'error'
    errorCode.value = 'OFFLINE_NO_MODELS'
    error.value = `${reason} Pobierz modele offline, aby przetłumaczyć na urządzeniu.`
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

    if (activeProvider.value === 'local') {
      translatePlainTextLocal(normalized, sourceLang, targetLang)
      return
    }

    if (!cloudflareConsent.value) {
      error.value =
        'Potwierdź zgodę na wysyłanie tekstu do Cloudflare Workers AI lub przełącz na tryb lokalny.'
      errorCode.value = null
      status.value = 'error'
      return
    }

    if (!checkOnline()) {
      handleCloudFallbackText(
        'Brak połączenia z internetem — przełączono na tryb lokalny.',
        normalized,
        sourceLang,
        targetLang,
      )
      return
    }

    fallbackNotice.value = ''
    extractedText.value = normalized
    translatedText.value = ''
    error.value = ''
    errorCode.value = null
    activeStage.value = 'loading-mt'
    status.value = 'translating'

    void getCloudflareClient()
      .then((client) => client.ocr({ text: normalized, sourceLang, targetLang }))
      .then((res) => {
        if (!res.ok) {
          if (res.error.status === 429) {
            handleCloudFallbackText(
              'Wyczerpano dzienny limit Cloudflare AI — przełączono na tryb lokalny.',
              normalized,
              sourceLang,
              targetLang,
            )
            return
          }
          if (!checkOnline() || res.error.status === 0 || res.error.status === 503) {
            handleCloudFallbackText(
              'Cloudflare AI jest niedostępne — przełączono na tryb lokalny.',
              normalized,
              sourceLang,
              targetLang,
            )
            return
          }
          error.value = res.error.message || 'Nie udało się przetłumaczyć tekstu w Cloudflare AI.'
          errorCode.value = 'RUNTIME_ERROR'
          activeStage.value = null
          status.value = 'error'
          return
        }
        translatedText.value = res.data.translatedText
        activeStage.value = null
        status.value = 'ready'
      })
      .catch(() => {
        handleCloudFallbackText(
          'Cloudflare AI jest niedostępne — przełączono na tryb lokalny.',
          normalized,
          sourceLang,
          targetLang,
        )
      })
  }

  const translateFileLocal = async (
    file: File,
    kind: 'image' | 'pdf',
    sourceLang: TranslatorLangCode,
    targetLang: TranslatorLangCode,
  ): Promise<void> => {
    const bytes = await file.arrayBuffer()
    error.value = ''
    errorCode.value = null
    translatedText.value = ''
    extractedText.value = ''
    translateProgress.value = { current: 0, total: 0 }
    activeStage.value = 'loading-ocr'
    status.value = 'ocr'
    ensureWorker().postMessage(
      {
        type: 'ocr-and-translate',
        bytes,
        kind,
        sourceLang,
        targetLang,
        ...(ocrModelKey.value === 'standard' ? {} : { ocrModel: ocrModelKey.value }),
        ...(mtModelKey.value === 'standard' ? {} : { mtModel: mtModelKey.value }),
        ...startRun(),
      },
      [bytes],
    )
  }

  const handleCloudFallbackFile = async (
    reason: string,
    file: File,
    kind: 'image' | 'pdf',
    sourceLang: TranslatorLangCode,
    targetLang: TranslatorLangCode,
  ): Promise<void> => {
    providerPreference.value = 'local'
    storage?.setItem(TRANSLATOR_PROVIDER_STORAGE_KEY, 'local')
    fallbackNotice.value = reason
    if (modelsReady.value) {
      await translateFileLocal(file, kind, sourceLang, targetLang)
      return
    }
    status.value = 'error'
    errorCode.value = 'OFFLINE_NO_MODELS'
    error.value = `${reason} Pobierz modele offline, aby przetłumaczyć plik na urządzeniu.`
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

    if (activeProvider.value === 'local') {
      await translateFileLocal(file, validation.kind, sourceLang, targetLang)
      return
    }

    if (validation.kind === 'pdf') {
      await handleCloudFallbackFile(
        'Rozpoznawanie PDF działa lokalnie na urządzeniu.',
        file,
        'pdf',
        sourceLang,
        targetLang,
      )
      return
    }

    if (!cloudflareConsent.value) {
      error.value =
        'Potwierdź zgodę na wysyłanie obrazu do Cloudflare Workers AI lub przełącz na tryb lokalny.'
      errorCode.value = null
      status.value = 'error'
      return
    }

    if (!checkOnline()) {
      await handleCloudFallbackFile(
        'Brak połączenia z internetem — przełączono na tryb lokalny.',
        file,
        'image',
        sourceLang,
        targetLang,
      )
      return
    }

    fallbackNotice.value = ''
    error.value = ''
    errorCode.value = null
    translatedText.value = ''
    extractedText.value = ''
    translateProgress.value = { current: 0, total: 0 }
    activeStage.value = 'loading-ocr'
    status.value = 'ocr'

    try {
      const encode = options.fileToBase64 ?? encodeImageFileAsBase64
      const imageBase64 = await encode(file)
      const client = await getCloudflareClient()
      const res = await client.ocr({ imageBase64, sourceLang, targetLang })
      if (!res.ok) {
        if (res.error.status === 429) {
          await handleCloudFallbackFile(
            'Wyczerpano dzienny limit Cloudflare AI — przełączono na tryb lokalny.',
            file,
            'image',
            sourceLang,
            targetLang,
          )
          return
        }
        if (!checkOnline() || res.error.status === 0 || res.error.status === 503) {
          await handleCloudFallbackFile(
            'Cloudflare AI jest niedostępne — przełączono na tryb lokalny.',
            file,
            'image',
            sourceLang,
            targetLang,
          )
          return
        }
        error.value = res.error.message || 'Nie udało się rozpoznać obrazu w Cloudflare AI.'
        errorCode.value = 'RUNTIME_ERROR'
        status.value = 'error'
        return
      }
      extractedText.value = res.data.extractedText
      translatedText.value = res.data.translatedText
      pageCount.value = 1
      status.value = 'ready'
    } catch {
      await handleCloudFallbackFile(
        'Cloudflare AI jest niedostępne — przełączono na tryb lokalny.',
        file,
        'image',
        sourceLang,
        targetLang,
      )
    }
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
    ocrCached,
    mtCached,
    providerPreference,
    cloudflareAvailable,
    cloudflareConsent,
    activeProvider,
    fallbackNotice,
    ocrModelKey,
    mtModelKey,
    selectedOcrModel,
    selectedMtModel,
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
    setOcrModelKey,
    setMtModelKey,
    refreshCloudflareStatus,
    setProviderPreference,
    acceptCloudflareConsent,
    revokeCloudflareConsent,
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
