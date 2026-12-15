/**
 * Dedykowany Web Worker lokalnego OCR i tłumaczenia ONNX w przeglądarce (ADR-0059).
 *
 * - OCR: `llamaindex/OCRia-nano-1` (latin, ~1,5 MB) przez `@llamaindex/liteparse-wasm`,
 *   odizolowany za interfejsem `LocalOcrEngine`.
 * - Tłumaczenie: `Xenova/m2m100_418M` (ONNX `q8`, MIT, 100 języków w tym FR/ES/EN <-> PL)
 *   przez `@huggingface/transformers` (self-hosted `onnxruntime-web`).
 * - Modele NIGDY nie są pobierane przy starcie aplikacji — wyłącznie na jawne
 *   żądanie `download-models`, z trwałym zapisem w Cache Storage do pracy offline.
 */
/// <reference lib="webworker" />
import initLiteParse, { LiteParse, OcriaNano } from '@llamaindex/liteparse-wasm'
import wasmUrl from '@llamaindex/liteparse-wasm/liteparse_wasm_bg.wasm?url'
import ortMjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import {
  AutoModelForImageTextToText,
  AutoProcessor,
  InterruptableStoppingCriteria,
  RawImage,
  TextStreamer,
  env,
  pipeline,
} from '@huggingface/transformers'
import {
  OCR_CACHE_NAME,
  TRANSFORMERS_CACHE_NAME,
  OCR_MODEL_ID,
  TRANSLATION_MODEL_ID,
  STT_MODEL_ID,
  LOCAL_STT_MODELS,
  LIVE_SAMPLE_RATE,
  applySourceGlossary,
  applyTargetGlossary,
  assessOcrQuality,
  createLiveVadState,
  extractGeneratedText,
  flushLiveVad,
  verifierGenerationOptions,
  formatPercent,
  isAllowedModelUrl,
  isOomOrGpuError,
  isTranscriptArtifact,
  liveModelCacheStatus,
  localMtModel,
  localOcrModel,
  normalizeLiveTranscript,
  normalizeOcrText,
  pushLiveVadFrame,
  rememberVerifierFailure,
  DEFAULT_ASSISTANT_LOCAL_MODEL,
  DEFAULT_LOCAL_MT_MODEL,
  DEFAULT_LOCAL_OCR_MODEL,
  assistantLocalModel,
  localModelLoadPlan,
  resolveModelMirrorBase,
  toNllbLangCode,
  variantId,
  splitTextIntoChunks,
  verifySegments,
  type TranslatorLangCode,
  type LiveSourceLang,
  type LiveSubtitle,
  type AssistantChatMessage,
  type ModelDownloadKind,
  type AssistantLocalModelKey,
  type LocalModelDtype,
  type LocalMtModel,
  type LocalMtModelKey,
  type LocalOcrModel,
  type LocalOcrModelKey,
  type LocalTextModel,
  type TranslatorWorkerRequest,
  type TranslatorWorkerResponse,
} from '@ordynariat/shared'
import { createAssistantRunner } from './assistantRunner'
import { PARTIAL_CACHE_NAME, createResumableFetch } from './resumableFetch'
import { createModelFetch } from './modelSource'

const workerScope = self as unknown as DedicatedWorkerGlobalScope

const resolveAbsoluteUrl = (raw: string): string => {
  try {
    return new URL(raw, workerScope.location.href).href
  } catch {
    return raw
  }
}

const resolvedWasmUrl = resolveAbsoluteUrl(wasmUrl)
const resolvedOrtMjsUrl = resolveAbsoluteUrl(ortMjsUrl)
const resolvedOrtWasmUrl = resolveAbsoluteUrl(ortWasmUrl)
const LOCAL_RUNTIME_URLS = new Set([resolvedWasmUrl, resolvedOrtMjsUrl, resolvedOrtWasmUrl])

// Konfiguracja Transformers.js: trwały cache przeglądarki, pojedynczy wątek WASM
// bez wymogu COOP/COEP oraz lokalnie hostowany runtime ORT (zgodny z CSP `'self'`).
env.allowLocalModels = false
env.allowRemoteModels = true
env.useBrowserCache = true
// Lustro modeli na naszym serwerze albo Hugging Face — szybsze źródło (ADR-0082).
// Klucze cache zostają adresami HF, więc model działa offline niezależnie od źródła.
// Bez znanego adresu strony (np. testy) zostaje zwykłe pobieranie z Hugging Face.
const pageOrigin = workerScope.location?.origin
const mirrorBase = resolveModelMirrorBase(import.meta.env.VITE_MODEL_MIRROR_URL, pageOrigin)
if (mirrorBase) {
  const modelFetch = createModelFetch({
    fetch: globalThis.fetch.bind(globalThis),
    mirrorBase,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? '',
  })
  env.fetch = modelFetch
  // OCR (liteparse) pobiera wagi zwykłym `fetch`, nie przez Transformers.js; inne adresy idą bez zmian.
  globalThis.fetch = modelFetch
}
if (env.backends?.onnx?.wasm) {
  if (!workerScope.crossOriginIsolated) {
    env.backends.onnx.wasm.numThreads = 1
  }
  env.backends.onnx.wasm.wasmPaths = {
    mjs: resolvedOrtMjsUrl,
    wasm: resolvedOrtWasmUrl,
  }
}

/** Wynik OCR; `confidences` — pewności elementów rozpoznanych przez OCR (skala 0–1). */
interface OcrOutput {
  text: string
  pageCount: number
  confidences: number[]
}

/** Cienki interfejs silnika OCR (ADR-0059) ułatwiający ewentualną podmianę wag. */
interface LocalOcrEngine {
  recognize(bytes: Uint8Array): Promise<OcrOutput>
  dispose(): void | Promise<void>
}

type TranslationItem = { translation_text?: unknown }

interface TranslatorPipelineLike {
  (
    text: string,
    options: { src_lang: string; tgt_lang: string },
  ): Promise<TranslationItem | TranslationItem[]>
  dispose?: () => Promise<void>
}

interface AsrItem {
  text?: unknown
}

interface AsrPipelineLike {
  (
    audio: Float32Array,
    options: {
      language?: string
      task?: string
      max_new_tokens?: number
      no_repeat_ngram_size?: number
    },
  ): Promise<AsrItem | AsrItem[]>
  dispose?: () => Promise<void>
}

interface TextGeneratorLike {
  (
    messages: AssistantChatMessage[],
    options: ReturnType<typeof verifierGenerationOptions> & {
      streamer?: TextStreamer
      stopping_criteria?: InterruptableStoppingCriteria
      /** Narzędzia lokalne (ADR-0077): szablon czatu Qwen3 wkłada je do promptu. */
      tools?: unknown[]
    },
  ): Promise<unknown>
  tokenizer: ConstructorParameters<typeof TextStreamer>[0]
  dispose?: () => Promise<void>
}

interface ProgressEventData {
  status?: string
  file?: string
  loaded?: number
  total?: number
  progress?: number
}

let wasmInitialized = false
let ocrEngine: LocalOcrEngine | null = null
let activeOcrModelKey: LocalOcrModelKey = DEFAULT_LOCAL_OCR_MODEL
let loadedOcrModelKey: LocalOcrModelKey | null = null
let translatorPipeline: TranslatorPipelineLike | null = null
let activeMtModelKey: LocalMtModelKey = DEFAULT_LOCAL_MT_MODEL
let loadedMtModelRepo: string | null = null
let asrPipeline: AsrPipelineLike | null = null
let activeSttModelId: string = STT_MODEL_ID
let loadedAsrModelId: string | null = null
const ALL_STT_MODEL_IDS = Object.values(LOCAL_STT_MODELS).map((option) => option.modelId)
let verifierPipeline: TextGeneratorLike | null = null
/** Model załadowanego `verifierPipeline` (ADR-0082): asystent może wybrać inny niż weryfikator. */
let verifierModel: LocalTextModel | null = null
/** Model wybrany do bieżącej rozmowy asystenta; czyta go `assistant.load`. */
let assistantModelKey: AssistantLocalModelKey = DEFAULT_ASSISTANT_LOCAL_MODEL
const STANDARD_MODEL = assistantLocalModel(DEFAULT_ASSISTANT_LOCAL_MODEL)
/** Model ostatniego pobierania asystenta: jego pliki usuwa „Przerwij” (ADR-0073). */
let discardVerifierModel: LocalTextModel = STANDARD_MODEL
let verifierLoading: { allowDownload: boolean; model: string; promise: Promise<TextGeneratorLike> } | null =
  null
let hasF16WebGpu: boolean | null = null
/** Sesja mszy: numeracja chroni przed wynikami starej sesji po stopie. */
let liveSession = 0
let liveActive = false
let liveSourceLang: LiveSourceLang = 'fr'
let liveVad = createLiveVadState()
let liveQueue: Array<{ samples: Float32Array; enqueuedAt: number }> = []
/** Trwające przetwarzanie kolejki: stop czeka na nie i nie zwalnia modeli pod inferencją. */
let liveProcessing: Promise<void> | null = null
let liveSubtitleId = 0
/** Limit kolejki: przy RTF > 1 lepiej jawnie zgubić najstarszy segment niż rosnąć w RAM. */
const MAX_LIVE_QUEUE = 4
// Wariant, który nie wstał na tym urządzeniu (np. q4f16 na GPU z wadliwym sterownikiem), nie wraca
// przy każdym sprawdzaniu: odczyt ~570 MB z cache i próba sesji WebGPU kosztują na telefonie (review r2).
const failedVariantsByModel = new Map<string, Set<string>>()
const failedVariants = (model: LocalTextModel): Set<string> => {
  let failed = failedVariantsByModel.get(model.repo)
  if (!failed) failedVariantsByModel.set(model.repo, (failed = new Set()))
  return failed
}

/**
 * `q4f16` wymaga GPU z `shader-f16` (review r1: Transformers.js nie sprawdza tego dla q4f16).
 * Sprawdzane tylko przy ładowaniu weryfikatora, nie przy każdym wejściu do widoku.
 */
async function detectF16WebGpu(): Promise<boolean> {
  if (hasF16WebGpu !== null) return hasF16WebGpu
  try {
    const gpu = (
      workerScope.navigator as Navigator & {
        gpu?: { requestAdapter(): Promise<{ features: ReadonlySet<string> } | null> }
      }
    ).gpu
    const adapter = gpu ? await gpu.requestAdapter() : null
    hasF16WebGpu = Boolean(adapter?.features.has('shader-f16'))
  } catch {
    hasF16WebGpu = false
  }
  return hasF16WebGpu
}

/** Warianty wag weryfikatora zapisane w Cache Storage razem z konfiguracją i tokenizerem (bez sondowania GPU). */
async function cachedVerifierDtypes(model: LocalTextModel = STANDARD_MODEL): Promise<Set<LocalModelDtype>> {
  const cached = new Set<LocalModelDtype>()
  if (typeof caches === 'undefined') return cached
  const cache = await caches.open(TRANSFORMERS_CACHE_NAME)
  const prefix = `/${model.repo}/resolve/main/`
  const urls = (await cache.keys()).map((req) => req.url).filter((url) => url.includes(prefix))
  const hasFile = (name: string): boolean => urls.some((url) => url.endsWith(prefix + name))
  if (!hasFile('config.json') || !hasFile('tokenizer.json')) return cached
  for (const variant of model.gpu ? [model.gpu, model.wasm] : [model.wasm]) {
    if (variant.files.every(hasFile)) cached.add(variant.dtype)
  }
  return cached
}

async function releaseOcr(): Promise<void> {
  if (!ocrEngine) return
  await ocrEngine.dispose()
  ocrEngine = null
  loadedOcrModelKey = null
}

// Jeden duży model w pamięci naraz (ADR-0061, ADR-0083): telefon nie uniesie dwóch sesji naraz.
async function releaseTranslator(): Promise<void> {
  if (!translatorPipeline) return
  await translatorPipeline.dispose?.()
  translatorPipeline = null
  loadedMtModelRepo = null
}

async function releaseAsr(): Promise<void> {
  if (!asrPipeline) return
  await asrPipeline.dispose?.()
  asrPipeline = null
  loadedAsrModelId = null
}

async function releaseVerifier(): Promise<void> {
  // Trwające ładowanie dokończyłoby się po zwolnieniu i zostawiło model w pamięci.
  await verifierLoading?.promise.catch(() => undefined)
  if (!verifierPipeline) return
  await verifierPipeline.dispose?.()
  verifierPipeline = null
  verifierModel = null
}

async function releaseAllModels(): Promise<void> {
  await releaseOcr()
  await releaseTranslator()
  await releaseAsr()
  await releaseVerifier()
}

const post = (message: TranslatorWorkerResponse): void => {
  workerScope.postMessage(message)
}

const extractRequestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return resolveAbsoluteUrl(input)
  if (input instanceof URL) return input.href
  return resolveAbsoluteUrl(input.url)
}

async function matchFromModelCaches(url: string): Promise<Response | undefined> {
  if (typeof caches === 'undefined') return undefined
  const [ocrCache, mtCache] = await Promise.all([
    caches.open(OCR_CACHE_NAME),
    caches.open(TRANSFORMERS_CACHE_NAME),
  ])
  const cachedOcr = await ocrCache.match(url)
  if (cachedOcr) return cachedOcr.clone()
  const cachedMt = await mtCache.match(url)
  if (cachedMt) return cachedMt.clone()
  return undefined
}

/**
 * Przechwytuje pobieranie plików WASM i wag `OCRia-nano-1`, zapisując je
 * w `OCR_CACHE_NAME`. W trybie `offlineOnly = true` blokuje każde wyjście
 * do sieci zarówno dla `globalThis.fetch`, jak i `env.fetch` Transformers.js.
 */
async function withOcrCacheFetch<T>(offlineOnly: boolean, fn: () => Promise<T>): Promise<T> {
  const originalFetch = globalThis.fetch.bind(globalThis)
  const originalEnvFetch = env.fetch

  const interceptedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = extractRequestUrl(input)
    const isRuntimeAsset = LOCAL_RUNTIME_URLS.has(url)
    const isModelAsset = isAllowedModelUrl(url)
    if ((!isRuntimeAsset && !isModelAsset) || typeof caches === 'undefined') {
      return originalFetch(input, init)
    }

    const cached = await matchFromModelCaches(url)
    if (cached) return cached

    if (offlineOnly) {
      throw new Error('OFFLINE_NO_MODELS')
    }

    const response = await originalFetch(input, init)
    if (response.ok) {
      const ocrCache = await caches.open(OCR_CACHE_NAME)
      await ocrCache.put(url, response.clone())
    }
    return response
  }

  globalThis.fetch = interceptedFetch
  // `env.fetch` przechwytujemy wyłącznie w trybie offline — przy jawnym pobieraniu
  // Transformers.js zapisuje wagi bezpośrednio do `transformers-cache` bez duplikacji.
  if (offlineOnly) {
    env.fetch = (input: string | URL, init?: RequestInit) => interceptedFetch(input, init)
  }

  try {
    return await fn()
  } finally {
    globalThis.fetch = originalFetch
    env.fetch = originalEnvFetch
  }
}

/** Kontroler trwającego pobierania modeli; `download-abort` go przerywa (ADR-0073). */
let downloadAbort: AbortController | null = null

/**
 * Uruchamia pobieranie z `AbortSignal` wpiętym w `fetch` i `env.fetch` Transformers.js.
 * Po przerwaniu wysyła `download-aborted` zamiast błędu; kompletne pliki zostają w cache.
 * Gdy abort przyszedł, ale pobieranie i tak się skończyło, zostaje tylko komunikat gotowości.
 */
async function runAbortableDownload(fn: () => Promise<void>): Promise<void> {
  const controller = new AbortController()
  downloadAbort = controller
  const originalFetch = globalThis.fetch
  const originalEnvFetch = env.fetch
  const abortError = (): DOMException => new DOMException('Pobieranie zatrzymane.', 'AbortError')
  const abortableFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    controller.signal.aborted
      ? Promise.reject(abortError())
      : originalFetch.call(globalThis, input, { ...init, signal: controller.signal })
  const abortableEnvFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    controller.signal.aborted
      ? Promise.reject(abortError())
      : originalEnvFetch(input instanceof Request ? input.url : input, { ...init, signal: controller.signal })
  // Przerwany plik modelu zostaje jako kawałek i jest dociągany przez Range (ADR-0073 pkt 7).
  const partials =
    typeof caches === 'undefined' ? null : await caches.open(PARTIAL_CACHE_NAME).catch(() => null)
  if (partials) {
    globalThis.fetch = createResumableFetch(abortableFetch, partials)
    const resumableEnvFetch = createResumableFetch(abortableEnvFetch, partials)
    env.fetch = (input: string | URL, init?: RequestInit) => resumableEnvFetch(input, init)
  } else {
    globalThis.fetch = abortableFetch
    env.fetch = (input: string | URL, init?: RequestInit) => abortableEnvFetch(input, init)
  }
  let aborted = false
  try {
    await fn()
  } catch (error) {
    if (!controller.signal.aborted) throw error
    aborted = true
  } finally {
    globalThis.fetch = originalFetch
    env.fetch = originalEnvFetch
    downloadAbort = null
  }
  if (aborted) post({ type: 'download-aborted' })
}

/**
 * Usuwa pliki przerwanego pobierania: tylko modele danego rodzaju (ADR-0073).
 * Tłumacz: wagi OCR bez plików runtime (potrzebne weryfikatorowi) i m2m100 tylko wtedy,
 * gdy w cache nie ma Whispera — inaczej m2m100 należy też do mszy na żywo.
 */
async function handleDownloadDiscard(kind: ModelDownloadKind): Promise<void> {
  if (kind === 'verifier') await handleClearVerifier(discardVerifierModel)
  else if (kind === 'live') await handleClearLiveModels()
  else {
    await releaseOcr()
    await releaseTranslator()
    if (typeof caches !== 'undefined') {
      const ocrCache = await caches.open(OCR_CACHE_NAME)
      const ocrKeys = await ocrCache.keys()
      await Promise.all(
        ocrKeys.filter((req) => !LOCAL_RUNTIME_URLS.has(req.url)).map((req) => ocrCache.delete(req)),
      )
      const mtRepo = localMtModel(activeMtModelKey).repo
      const cache = await caches.open(TRANSFORMERS_CACHE_NAME)
      const keys = await cache.keys()
      if (!keys.some((req) => ALL_STT_MODEL_IDS.some((id) => req.url.includes(id)))) {
        await Promise.all(keys.filter((req) => req.url.includes(mtRepo)).map((req) => cache.delete(req)))
      }
      if (activeOcrModelKey !== DEFAULT_LOCAL_OCR_MODEL) {
        const ocrRepo = localOcrModel(activeOcrModelKey).repo
        await Promise.all(keys.filter((req) => req.url.includes(ocrRepo)).map((req) => cache.delete(req)))
      }
    }
  }
  if (typeof caches !== 'undefined') {
    const ids = {
      translator: [
        OCR_MODEL_ID,
        localOcrModel(activeOcrModelKey).repo,
        TRANSLATION_MODEL_ID,
        localMtModel(activeMtModelKey).repo,
      ],
      verifier: [discardVerifierModel.repo],
      live: ALL_STT_MODEL_IDS,
    }[kind]
    const partials = await caches.open(PARTIAL_CACHE_NAME)
    const keys = await partials.keys()
    await Promise.all(
      keys.filter((req) => ids.some((id) => req.url.includes(id))).map((req) => partials.delete(req)),
    )
  }
  post({ type: 'download-discarded', kind })
}

async function cacheLocalRuntimeAssets(): Promise<void> {
  if (typeof caches === 'undefined') return
  const cache = await caches.open(OCR_CACHE_NAME)
  for (const url of LOCAL_RUNTIME_URLS) {
    const existing = await cache.match(url)
    if (existing) continue
    const response = await fetch(url)
    if (response.ok) await cache.put(url, response.clone())
  }
}

async function inspectCacheStatus(
  model: LocalTextModel = STANDARD_MODEL,
  sttModelId = activeSttModelId,
  ocrKey: LocalOcrModelKey = activeOcrModelKey,
  mtKey: LocalMtModelKey = activeMtModelKey,
): Promise<{
  ocrCached: boolean
  mtCached: boolean
  sttCached: boolean
  ready: boolean
  verifierCached: boolean
}> {
  if (typeof caches === 'undefined') {
    return { ocrCached: false, mtCached: false, sttCached: false, ready: false, verifierCached: false }
  }
  const mtCache = await caches.open(TRANSFORMERS_CACHE_NAME)
  const mtUrls = (await mtCache.keys()).map((req) => req.url)

  const ocrSpec: LocalOcrModel = localOcrModel(ocrKey)
  let ocrCached = false
  if (ocrSpec.key === 'standard') {
    const ocrCache = await caches.open(OCR_CACHE_NAME)
    const ocrUrls = (await ocrCache.keys()).map((req) => req.url)
    ocrCached =
      ocrUrls.some((url) => url.includes('det.onnx')) && ocrUrls.some((url) => url.includes('rec_latin.onnx'))
  } else {
    const prefix = `/${ocrSpec.repo}/resolve/`
    const repoUrls = mtUrls.filter((url) => url.includes(prefix))
    ocrCached =
      repoUrls.some((url) => url.endsWith('/config.json')) && repoUrls.some((url) => url.includes('.onnx'))
  }

  const mtSpec: LocalMtModel = localMtModel(mtKey)
  const { sttCached, mtCached } = liveModelCacheStatus(mtUrls, {
    sttModelId,
    mtModelId: mtSpec.repo,
  })

  // Ten sam plan co przy ładowaniu (review r2): sam q4f16 w cache bez GPU z `shader-f16` nie jest „pobrany”.
  // GPU sondujemy tylko wtedy, gdy w cache jest wyłącznie q4f16.
  const verifierDtypes = await cachedVerifierDtypes(model)
  const gpuOnly =
    model.gpu !== null && verifierDtypes.has(model.gpu.dtype) && !verifierDtypes.has(model.wasm.dtype)
  const verifierCached =
    localModelLoadPlan(model, {
      hasF16WebGpu: gpuOnly && (await detectF16WebGpu()),
      cachedDtypes: verifierDtypes,
      allowDownload: false,
      failedVariants: failedVariants(model),
    }).length > 0

  return { ocrCached, mtCached, sttCached, ready: ocrCached && mtCached, verifierCached }
}

function createLiteParseOcrEngine(ocria: OcriaNano): LocalOcrEngine {
  return {
    async recognize(bytes: Uint8Array): Promise<OcrOutput> {
      const parser = LiteParse.withOcriaNano({ ocrEnabled: true, outputFormat: 'text' }, ocria)
      try {
        const result = await parser.parse(bytes)
        const confidences = (result.pages ?? []).flatMap((page) =>
          (page.textItems ?? []).flatMap((item) =>
            typeof item.confidence === 'number' ? [item.confidence] : [],
          ),
        )
        return {
          text: result.text ?? '',
          pageCount: result.pages?.length || 1,
          confidences,
        }
      } finally {
        parser.free()
      }
    },
    dispose(): void {
      ocria.free()
    },
  }
}

async function createVlmOcrEngine(
  ocrSpec: LocalOcrModel,
  onProgress?: (event: ProgressEventData) => void,
): Promise<LocalOcrEngine> {
  const useGpu = ocrSpec.dtypeGpu !== null && (await detectF16WebGpu())
  const device = useGpu ? 'webgpu' : 'wasm'
  const dtype = useGpu && ocrSpec.dtypeGpu ? ocrSpec.dtypeGpu : ocrSpec.dtypeWasm
  const processor = await AutoProcessor.from_pretrained(ocrSpec.repo, {
    progress_callback: onProgress as ((data: unknown) => void) | undefined,
  })
  const model = await AutoModelForImageTextToText.from_pretrained(ocrSpec.repo, {
    device,
    dtype: dtype === 'fp32' ? undefined : dtype,
    progress_callback: onProgress as ((data: unknown) => void) | undefined,
  })
  const prompt = ocrSpec.promptTask ?? '<OCR>'
  return {
    async recognize(bytes: Uint8Array): Promise<OcrOutput> {
      const image = await RawImage.fromBlob(new Blob([bytes.slice().buffer]))
      const inputs = await (
        processor as unknown as (img: unknown, text: string) => Promise<Record<string, unknown>>
      )(image, prompt)
      const generatedIds = await (
        model as unknown as {
          generate: (
            args: Record<string, unknown>,
          ) => Promise<{ slice: (s: unknown, e: unknown[]) => unknown }>
        }
      ).generate({ ...inputs, max_new_tokens: 1024 })
      const decoded = (
        processor as unknown as {
          batch_decode: (ids: unknown, opts: { skip_special_tokens: boolean }) => string[]
        }
      ).batch_decode(generatedIds, { skip_special_tokens: true })
      const text = (decoded[0] ?? '').replace(prompt, '').trim()
      return { text, pageCount: 1, confidences: text ? [0.9] : [] }
    },
    async dispose(): Promise<void> {
      await (model as unknown as { dispose?: () => Promise<void> }).dispose?.()
    },
  }
}

async function ensureOcrLoaded(
  offlineOnly: boolean,
  ocrKey: LocalOcrModelKey = activeOcrModelKey,
  onProgress?: (event: ProgressEventData) => void,
): Promise<LocalOcrEngine> {
  if (ocrEngine && loadedOcrModelKey === ocrKey) return ocrEngine
  await releaseOcr()
  const ocrSpec = localOcrModel(ocrKey)
  if (ocrSpec.key !== 'standard') {
    await releaseTranslator()
    await releaseAsr()
    await releaseVerifier()
    if (offlineOnly) {
      const status = await inspectCacheStatus(STANDARD_MODEL, activeSttModelId, ocrKey, activeMtModelKey)
      if (!status.ocrCached) throw new Error('OFFLINE_NO_MODELS')
    } else {
      await cacheLocalRuntimeAssets()
    }
    const loadVlm = () => createVlmOcrEngine(ocrSpec, onProgress)
    ocrEngine = offlineOnly ? await withOcrCacheFetch(true, loadVlm) : await loadVlm()
    loadedOcrModelKey = ocrKey
    return ocrEngine
  }
  return withOcrCacheFetch(offlineOnly, async () => {
    if (!wasmInitialized) {
      await initLiteParse({ module_or_path: wasmUrl })
      wasmInitialized = true
    }
    const ocria = await OcriaNano.fromUrl({
      scripts: ['latin'],
      layout: false,
      verify: true,
    })
    ocrEngine = createLiteParseOcrEngine(ocria)
    loadedOcrModelKey = 'standard'
    return ocrEngine
  })
}

async function loadTranslatorPipeline(
  allowDownload: boolean,
  onProgress?: (event: ProgressEventData) => void,
  mtKey: LocalMtModelKey = activeMtModelKey,
): Promise<TranslatorPipelineLike> {
  const mtSpec = localMtModel(mtKey)
  if (translatorPipeline && loadedMtModelRepo === mtSpec.repo) return translatorPipeline
  await releaseTranslator()
  await releaseVerifier()
  if (loadedOcrModelKey !== 'standard') await releaseOcr()
  if (!allowDownload) {
    const status = await inspectCacheStatus(STANDARD_MODEL, activeSttModelId, activeOcrModelKey, mtKey)
    if (!status.mtCached) {
      throw new Error('OFFLINE_NO_MODELS')
    }
  } else {
    await cacheLocalRuntimeAssets()
  }

  // `env.allowRemoteModels` pozostaje `true`, ponieważ Transformers.js v4
  // rozwiązuje wpisy w `transformers-cache` po kluczach URL z Hugging Face.
  // Gdy `!allowDownload`, `withOcrCacheFetch(true)` przechwytuje również
  // `env.fetch`, gwarantując zero wyjść do sieci i brak cichego pobierania.
  env.allowRemoteModels = true
  const useGpu = mtSpec.dtypeGpu !== null && (await detectF16WebGpu())
  const device = useGpu ? 'webgpu' : 'wasm'
  const dtype = useGpu && mtSpec.dtypeGpu ? mtSpec.dtypeGpu : mtSpec.dtypeWasm
  const load = async (): Promise<TranslatorPipelineLike> => {
    const instance = await pipeline('translation', mtSpec.repo, {
      ...(mtSpec.repo === TRANSLATION_MODEL_ID
        ? { dtype: 'q8' }
        : { device, dtype: dtype === 'fp32' ? undefined : dtype }),
      progress_callback: onProgress as ((data: unknown) => void) | undefined,
    })
    return instance as unknown as TranslatorPipelineLike
  }

  translatorPipeline = allowDownload ? await load() : await withOcrCacheFetch(true, load)
  loadedMtModelRepo = mtSpec.repo
  return translatorPipeline
}

/** Ładuje Qwen3 (ADR-0061); offline tylko z cache, bez cichego pobierania. */
async function loadVerifierPipeline(
  allowDownload: boolean,
  onProgress?: (event: ProgressEventData) => void,
  model: LocalTextModel = STANDARD_MODEL,
): Promise<TextGeneratorLike> {
  const loaded = (): boolean => verifierPipeline !== null && verifierModel?.repo === model.repo
  if (loaded()) return verifierPipeline!
  // Jeden model w pamięci: równoległe wywołania czekają na trwające ładowanie zamiast ładować drugą kopię.
  while (verifierLoading) {
    const pending = verifierLoading
    if (pending.model === model.repo && (pending.allowDownload || !allowDownload)) return pending.promise
    await pending.promise.catch(() => undefined)
    if (loaded()) return verifierPipeline!
  }
  // Inny model w pamięci (ADR-0082): zwalniamy go przed załadowaniem wybranego.
  await releaseVerifier()
  const promise = loadVerifierPipelineOnce(allowDownload, model, onProgress).finally(() => {
    verifierLoading = null
  })
  verifierLoading = { allowDownload, model: model.repo, promise }
  return promise
}

async function loadVerifierPipelineOnce(
  allowDownload: boolean,
  model: LocalTextModel,
  onProgress?: (event: ProgressEventData) => void,
): Promise<TextGeneratorLike> {
  await releaseOcr()
  await releaseTranslator()
  await releaseAsr()
  const planInput = {
    hasF16WebGpu: await detectF16WebGpu(),
    cachedDtypes: await cachedVerifierDtypes(model),
    allowDownload,
  }
  const plan = localModelLoadPlan(model, { ...planInput, failedVariants: failedVariants(model) })
  if (plan.length === 0) {
    // Wagi są, ale każdy wariant już zawiódł na tym urządzeniu: to nie jest brak pobrania.
    if (localModelLoadPlan(model, planInput).length > 0) throw new VerifierRuntimeFailedError()
    throw new VerifierNotDownloadedError()
  }
  let lastError: unknown = null
  for (const { device, dtype } of plan) {
    const load = async (): Promise<TextGeneratorLike> => {
      const instance = await pipeline('text-generation', model.repo, {
        device,
        dtype: dtype === 'fp32' ? undefined : dtype,
        progress_callback: onProgress as ((data: unknown) => void) | undefined,
      })
      return instance as unknown as TextGeneratorLike
    }
    try {
      verifierPipeline = allowDownload ? await load() : await withOcrCacheFetch(true, load)
      verifierModel = model
      return verifierPipeline
    } catch (error) {
      lastError = error // np. q4f16 nie wstał na tym GPU → następny wariant
      rememberVerifierFailure(failedVariants(model), {
        dtype: variantId({ device, dtype, files: [] }),
        wasCached: planInput.cachedDtypes.has(dtype),
        error,
      })
    }
  }
  throw lastError
}

/** Weryfikator nie ma w cache żadnego wariantu wag. */
class VerifierNotDownloadedError extends Error {}

/** Każdy wariant z cache już zawiódł na tym urządzeniu; komunikat trafia wprost do UI. */
class VerifierRuntimeFailedError extends Error {
  constructor() {
    super('Model sprawdzający nie działa na tym urządzeniu. Tłumaczenie działa bez sprawdzania.')
  }
}

/** Callback postępu pobierania: sumuje pliki i mapuje udział na zakres `from..to` paska. */
function trackDownloadProgress(
  stage: 'ocr' | 'mt' | 'verifier' | 'stt',
  fallbackFile: string,
  from: number,
  to: number,
): (info: ProgressEventData) => void {
  const fileTotals = new Map<string, { loaded: number; total: number }>()
  return (info) => {
    const fileName = info.file ?? fallbackFile
    if (typeof info.loaded === 'number' && typeof info.total === 'number' && info.total > 0) {
      fileTotals.set(fileName, { loaded: info.loaded, total: info.total })
    } else if (info.status === 'done') {
      const prev = fileTotals.get(fileName)
      if (prev) fileTotals.set(fileName, { loaded: prev.total, total: prev.total })
    }

    let sumLoaded = 0
    let sumTotal = 0
    for (const item of fileTotals.values()) {
      sumLoaded += item.loaded
      sumTotal += item.total
    }
    const ratio =
      sumTotal > 0 ? sumLoaded / sumTotal : typeof info.progress === 'number' ? info.progress / 100 : 0
    const fileProgress =
      typeof info.progress === 'number'
        ? Math.max(0, Math.min(100, Math.round(info.progress)))
        : formatPercent(info.loaded ?? 0, info.total ?? 0)
    const overallProgress = Math.max(from, Math.min(99, Math.round(from + ratio * (to - from))))

    post({ type: 'download-progress', stage, file: fileName, fileProgress, overallProgress })
  }
}

function extractTranslatedText(output: TranslationItem | TranslationItem[]): string {
  const first = Array.isArray(output) ? output[0] : output
  return typeof first?.translation_text === 'string' ? first.translation_text.trim() : ''
}

async function handleDownloadModels(
  ocrKey: LocalOcrModelKey = activeOcrModelKey,
  mtKey: LocalMtModelKey = activeMtModelKey,
): Promise<void> {
  activeOcrModelKey = ocrKey
  activeMtModelKey = mtKey
  const ocrSpec = localOcrModel(ocrKey)
  const mtSpec = localMtModel(mtKey)
  const ocrShare = ocrSpec.key === 'standard' ? 8 : 45
  post({
    type: 'download-progress',
    stage: 'ocr',
    file: ocrSpec.repo,
    fileProgress: 5,
    overallProgress: 2,
  })

  await ensureOcrLoaded(
    false,
    ocrKey,
    ocrSpec.key === 'standard' ? undefined : trackDownloadProgress('ocr', ocrSpec.repo, 2, ocrShare),
  )

  post({
    type: 'download-progress',
    stage: 'ocr',
    file: ocrSpec.repo,
    fileProgress: 100,
    overallProgress: ocrShare,
  })

  await releaseOcr()
  await loadTranslatorPipeline(true, trackDownloadProgress('mt', mtSpec.repo, ocrShare, 99), mtKey)

  post({
    type: 'download-progress',
    stage: 'mt',
    file: mtSpec.repo,
    fileProgress: 100,
    overallProgress: 100,
  })
  await releaseTranslator()
  post({ type: 'models-ready', downloadedAt: new Date().toISOString() })
}

async function handleDownloadVerifier(model: LocalTextModel): Promise<void> {
  await cacheLocalRuntimeAssets()
  post({
    type: 'download-progress',
    stage: 'verifier',
    file: model.repo,
    fileProgress: 0,
    overallProgress: 0,
  })
  await loadVerifierPipeline(true, trackDownloadProgress('verifier', model.repo, 0, 99), model)
  // Bez trzymania wag w pamięci po pobraniu: model wstaje dopiero przy pierwszym pytaniu (ADR-0082).
  await releaseVerifier()
  post({ type: 'verifier-ready' })
}

/** Usuwa tylko wpisy weryfikatora; m2m100 we wspólnym `transformers-cache` zostaje. */
async function handleClearVerifier(model: LocalTextModel): Promise<void> {
  await releaseVerifier()
  if (typeof caches !== 'undefined') {
    const cache = await caches.open(TRANSFORMERS_CACHE_NAME)
    const keys = await cache.keys()
    await Promise.all(
      keys.filter((req) => req.url.includes(`/${model.repo}/`)).map((req) => cache.delete(req)),
    )
  }
  post({ type: 'verifier-cleared' })
}

async function handleClearModels(): Promise<void> {
  await releaseAllModels()
  if (typeof caches !== 'undefined') {
    await Promise.all([caches.delete(OCR_CACHE_NAME), caches.delete(TRANSFORMERS_CACHE_NAME)])
  }
  post({ type: 'models-cleared' })
}

async function translateChunks(
  text: string,
  sourceLang: TranslatorLangCode,
  targetLang: TranslatorLangCode,
  verify: boolean,
  mtKey: LocalMtModelKey = activeMtModelKey,
): Promise<void> {
  activeMtModelKey = mtKey
  const chunks = splitTextIntoChunks(text, 420)
  if (!chunks.length) {
    post({
      type: 'error',
      code: 'OCR_EMPTY',
      message: 'Brak tekstu do przetłumaczenia.',
    })
    return
  }

  post({ type: 'translator-stage', stage: 'loading-mt' })
  const mtSpec = localMtModel(mtKey)
  let translator: TranslatorPipelineLike
  try {
    translator = await loadTranslatorPipeline(false, undefined, mtKey)
  } catch (err) {
    if (isOomOrGpuError(err)) {
      await releaseAllModels()
      post({
        type: 'error',
        code: 'OOM_FALLBACK',
        message:
          'Brak pamięci lub wsparcia WebGPU dla większego modelu tłumaczenia — przywrócono model domyślny.',
      })
      return
    }
    post({
      type: 'error',
      code: 'OFFLINE_NO_MODELS',
      message: 'Modele offline nie są jeszcze pobrane na tym urządzeniu. Kliknij „Pobierz modele”.',
    })
    return
  }

  post({ type: 'translator-stage', stage: 'translating' })
  const srcCode = mtSpec.langScheme === 'nllb200' ? toNllbLangCode(sourceLang) : sourceLang
  const tgtCode = mtSpec.langScheme === 'nllb200' ? toNllbLangCode(targetLang) : targetLang
  const translatedChunks: string[] = []
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i] ?? ''
    const output = await translator(chunk, {
      src_lang: srcCode,
      tgt_lang: tgtCode,
    })
    const part = extractTranslatedText(output)
    translatedChunks.push(part || chunk)
    post({
      type: 'translate-progress',
      currentChunk: i + 1,
      totalChunks: chunks.length,
      partialText: translatedChunks.join('\n\n'),
    })
  }

  post({
    type: 'translate-result',
    translatedText: translatedChunks.join('\n\n'),
  })

  if (verify) {
    await verifyChunks(
      chunks.map((source, i) => ({ source, translation: translatedChunks[i] ?? '' })),
      sourceLang,
      targetLang,
    )
  }
}

/** Drugi etap (ADR-0061): tłumaczenie już widoczne, weryfikacja tylko je oznacza. */
async function verifyChunks(
  pairs: Array<{ source: string; translation: string }>,
  sourceLang: TranslatorLangCode,
  targetLang: TranslatorLangCode,
): Promise<void> {
  post({ type: 'translator-stage', stage: 'loading-verifier' })
  let generator: TextGeneratorLike
  try {
    generator = await loadVerifierPipeline(false)
  } catch (error) {
    post({
      type: 'verify-error',
      message:
        error instanceof VerifierNotDownloadedError
          ? 'Model sprawdzający nie jest pobrany na tym urządzeniu. Tłumaczenie pokazano bez sprawdzenia.'
          : 'Nie udało się uruchomić modelu sprawdzającego na tym urządzeniu. Tłumaczenie pokazano bez sprawdzenia.',
      // UI liczy gotowość tym samym planem (review r3): gdy żaden wariant z cache nie wstanie, pokazuje pobranie q8.
      verifierUsable: (await inspectCacheStatus()).verifierCached,
    })
    return
  }

  post({ type: 'translator-stage', stage: 'verifying' })
  const segments = await verifySegments(pairs, {
    sourceLang,
    targetLang,
    generate: async (messages, maxNewTokens) =>
      extractGeneratedText(await generator(messages, verifierGenerationOptions(maxNewTokens))),
    onProgress: (current, total) => post({ type: 'verify-progress', current, total }),
  })
  post({ type: 'verify-result', segments })
}

/** Asystent na wspólnym Qwen3 (ADR-0064 pkt 2): tylko z cache, jedna odpowiedź naraz. */
const assistant = createAssistantRunner({
  post,
  classify: (error) =>
    error instanceof VerifierNotDownloadedError
      ? 'NOT_DOWNLOADED'
      : isOomOrGpuError(error)
        ? 'OOM_FALLBACK'
        : error instanceof VerifierRuntimeFailedError
          ? 'RUNTIME_FAILED'
          : 'RUNTIME_ERROR',
  load: async () => {
    const selected = assistantLocalModel(assistantModelKey)
    const generator = await loadVerifierPipeline(false, undefined, selected)
    return async (messages, { maxNewTokens, tools, onText, stopping }) => {
      const criteria = new InterruptableStoppingCriteria()
      stopping.onInterrupt = () => criteria.interrupt()
      // Bez `skip_special_tokens`: `</think>` musi przetrwać, znaczniki `<|…|>` usuwa runner.
      const streamer = new TextStreamer(generator.tokenizer, {
        skip_prompt: true,
        skip_special_tokens: false,
        callback_function: onText,
      })
      const passTools = selected.supportsTools && tools?.length ? tools : undefined
      await generator(messages, {
        ...verifierGenerationOptions(maxNewTokens),
        ...(passTools ? { tools: passTools } : {}),
        streamer,
        stopping_criteria: criteria,
      })
    }
  },
})

/* ---------- Tryb mszy (issue #409, ADR-0070) ---------- */

function extractAsrText(output: AsrItem | AsrItem[]): string {
  const first = Array.isArray(output) ? output[0] : output
  return typeof first?.text === 'string' ? first.text : ''
}

/** Ładuje wybrany wariant Whispera z cache (GPU q4f16 lub WASM q8); jeden model w pamięci. */
async function loadAsrPipeline(
  allowDownload: boolean,
  onProgress?: (event: ProgressEventData) => void,
  sttModelId = activeSttModelId,
): Promise<AsrPipelineLike> {
  if (asrPipeline && loadedAsrModelId === sttModelId) return asrPipeline
  if (asrPipeline && loadedAsrModelId !== sttModelId) await releaseAsr()
  await releaseOcr()
  await releaseVerifier()
  if (!allowDownload) {
    const status = await inspectCacheStatus(
      STANDARD_MODEL,
      sttModelId,
      activeOcrModelKey,
      DEFAULT_LOCAL_MT_MODEL,
    )
    if (!status.sttCached) throw new Error('OFFLINE_NO_MODELS')
  } else {
    await cacheLocalRuntimeAssets()
  }
  const sttSpec = Object.values(LOCAL_STT_MODELS).find((item) => item.modelId === sttModelId)
  const useGpu = sttSpec?.dtypeGpu === 'q4f16' && (await detectF16WebGpu())
  const loadWith = async (device: 'webgpu' | 'wasm', dtype: 'q4f16' | 'q8'): Promise<AsrPipelineLike> => {
    const instance = await pipeline('automatic-speech-recognition', sttModelId, {
      ...(device === 'webgpu' ? { device, dtype } : { dtype }),
      progress_callback: onProgress as ((data: unknown) => void) | undefined,
    })
    return instance as unknown as AsrPipelineLike
  }
  const load = async (): Promise<AsrPipelineLike> => {
    if (useGpu) {
      try {
        return await loadWith('webgpu', 'q4f16')
      } catch (gpuError) {
        if (!isOomOrGpuError(gpuError)) throw gpuError
      }
    }
    return loadWith('wasm', sttSpec?.dtypeWasm ?? 'q8')
  }
  asrPipeline = allowDownload ? await load() : await withOcrCacheFetch(true, load)
  loadedAsrModelId = sttModelId
  return asrPipeline
}

async function transcribeLiveSegment(samples: Float32Array): Promise<string> {
  const asr = asrPipeline
  if (!asr) return ''
  const output = await asr(samples, {
    language: liveSourceLang,
    task: 'transcribe',
    max_new_tokens: 96,
    no_repeat_ngram_size: 3,
  })
  return extractAsrText(output)
}

async function processLiveQueue(session: number): Promise<void> {
  try {
    while (session === liveSession && liveQueue.length > 0) {
      const item = liveQueue.shift()
      if (!item) break
      post({ type: 'live-stage', stage: 'transcribing' })
      const rawText = await transcribeLiveSegment(item.samples)
      if (session !== liveSession) return
      const sourceText = normalizeLiveTranscript(rawText)
      if (!sourceText || isTranscriptArtifact(sourceText)) continue

      const canonicalSource = applySourceGlossary(sourceText, liveSourceLang)
      post({ type: 'live-stage', stage: 'translating' })
      const translator = await loadTranslatorPipeline(false, undefined, DEFAULT_LOCAL_MT_MODEL)
      if (session !== liveSession) return
      const output = await translator(canonicalSource, {
        src_lang: liveSourceLang,
        tgt_lang: 'pl',
      })
      if (session !== liveSession) return
      const translated = applyTargetGlossary(
        canonicalSource,
        extractTranslatedText(output) || canonicalSource,
        liveSourceLang,
      )
      liveSubtitleId += 1
      const subtitle: LiveSubtitle = {
        id: `live-${liveSubtitleId}`,
        sourceText: canonicalSource,
        translatedText: translated,
        durationMs: Math.round((item.samples.length / LIVE_SAMPLE_RATE) * 1000),
        latencyMs: Math.round(performance.now() - item.enqueuedAt),
      }
      post({ type: 'live-segment', subtitle })
    }
    if (session === liveSession && liveQueue.length === 0) {
      post({ type: 'live-stage', stage: null })
    }
  } catch {
    // Wynik starej sesji (stop albo nowy start) nie trafia do UI.
    if (session !== liveSession) return
    // Surowy tekst wyjątku zostaje w workerze: do użytkownika trafia komunikat po polsku.
    post({
      type: 'live-error',
      code: 'RUNTIME_ERROR',
      message: 'Nie udało się przetłumaczyć fragmentu mszy.',
    })
  } finally {
    liveProcessing = null
    // Nowa sesja wystartowała podczas inferencji: jej segmenty czekają, więc startujemy pętlę od razu.
    if (liveQueue.length > 0) liveProcessing = processLiveQueue(liveSession)
  }
}

function enqueueLiveSegment(samples: Float32Array): void {
  liveQueue.push({ samples, enqueuedAt: performance.now() })
  if (liveQueue.length > MAX_LIVE_QUEUE) {
    const dropped = liveQueue.length - MAX_LIVE_QUEUE
    liveQueue.splice(0, dropped)
    post({ type: 'live-dropped', count: dropped })
  }
  liveProcessing ??= processLiveQueue(liveSession)
}

async function handleLiveStart(sourceLang: LiveSourceLang, sttModelId?: string): Promise<void> {
  if (sttModelId) activeSttModelId = sttModelId
  liveSession += 1
  const session = liveSession
  liveSourceLang = sourceLang
  liveVad = createLiveVadState()
  liveQueue = []
  liveActive = false
  /** Stop w trakcie ładowania: modele nie mogą zostać w RAM bez sesji. */
  const releaseIfStale = async (): Promise<boolean> => {
    if (session === liveSession) return false
    await releaseAsr()
    await releaseTranslator()
    return true
  }
  try {
    post({ type: 'live-stage', stage: 'loading-stt' })
    await loadAsrPipeline(false, undefined, activeSttModelId)
    if (await releaseIfStale()) return
    post({ type: 'live-stage', stage: 'loading-mt' })
    await loadTranslatorPipeline(false, undefined, DEFAULT_LOCAL_MT_MODEL)
    if (await releaseIfStale()) return
  } catch (error) {
    if (await releaseIfStale()) return
    await releaseAllModels()
    if (isOomOrGpuError(error)) {
      post({
        type: 'live-error',
        code: 'OOM_FALLBACK',
        message: 'Brak pamięci lub wsparcia WebGPU dla większego modelu mowy — przywrócono model Mały.',
      })
      return
    }
    const offline = error instanceof Error && error.message === 'OFFLINE_NO_MODELS'
    post({
      type: 'live-error',
      code: offline ? 'OFFLINE_NO_MODELS' : 'RUNTIME_ERROR',
      message: offline
        ? 'Modele mszy nie są pobrane. Kliknij „Pobierz modele mszy” i spróbuj ponownie.'
        : 'Nie udało się wczytać modeli mszy.',
    })
    return
  }
  if (session !== liveSession) return
  liveActive = true
  post({ type: 'live-ready', sttCached: true, mtCached: true })
}

function handleLiveAudio(buffer: ArrayBuffer, inputRate: number): void {
  if (!liveActive) return
  if (inputRate !== LIVE_SAMPLE_RATE) {
    post({
      type: 'live-error',
      code: 'RUNTIME_ERROR',
      message: 'Nieobsługiwana częstotliwość próbkowania.',
    })
    return
  }
  for (const segment of pushLiveVadFrame(liveVad, new Float32Array(buffer))) enqueueLiveSegment(segment)
}

async function handleLiveStop(): Promise<void> {
  liveActive = false
  const stoppedSession = liveSession
  for (const segment of flushLiveVad(liveVad)) enqueueLiveSegment(segment)
  const deadline = performance.now() + 10000
  while ((liveProcessing || liveQueue.length > 0) && performance.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  // Start w trakcie drenowania przejął sesję i modele: ten stop jest już nieaktualny i nie wolno mu ich ruszać.
  if (liveSession !== stoppedSession) return
  liveSession += 1
  const session = liveSession
  liveQueue = []
  const active = liveProcessing
  const releaseModels = async (): Promise<void> => {
    // Nowa sesja wystartowała przed końcem starej inferencji: modele są jej, nie do zwolnienia.
    if (session !== liveSession) return
    await releaseAsr()
    await releaseTranslator()
  }
  if (active) {
    // Inferencja nie zmieściła się w limicie: zwalniamy modele po jej końcu,
    // żeby nie wywrócić trwającego wywołania (wynik i tak jest już nieaktualny).
    void active.finally(releaseModels)
  } else {
    await releaseModels()
  }
  post({ type: 'live-stopped' })
}

async function handleDownloadLiveModels(sttModelId?: string): Promise<void> {
  const modelId = sttModelId || activeSttModelId
  activeSttModelId = modelId
  try {
    await cacheLocalRuntimeAssets()
    post({
      type: 'download-progress',
      stage: 'stt',
      file: modelId,
      fileProgress: 0,
      overallProgress: 1,
    })
    await loadAsrPipeline(true, trackDownloadProgress('stt', modelId, 1, 40), modelId)
    post({
      type: 'download-progress',
      stage: 'stt',
      file: modelId,
      fileProgress: 100,
      overallProgress: 40,
    })
    // Jeden duży model w pamięci naraz (ADR-0061): Whisper zwalniamy przed wczytaniem m2m100.
    await releaseAsr()
    await loadTranslatorPipeline(
      true,
      trackDownloadProgress('mt', TRANSLATION_MODEL_ID, 40, 99),
      DEFAULT_LOCAL_MT_MODEL,
    )
    post({
      type: 'download-progress',
      stage: 'mt',
      file: TRANSLATION_MODEL_ID,
      fileProgress: 100,
      overallProgress: 100,
    })
    // Pobranie nie ma zostawiać setek MB w RAM — modele wczytamy przy starcie sesji.
    await releaseTranslator()
    post({ type: 'live-models-ready' })
  } catch (error) {
    await releaseAsr()
    await releaseTranslator()
    if (downloadAbort?.signal.aborted) throw error
    post({
      type: 'live-error',
      code: 'RUNTIME_ERROR',
      message: error instanceof Error ? error.message : 'Nie udało się pobrać modeli mszy.',
    })
  }
}

/** Usuwa wybrany (lub wszystkie) lokalne modele mowy; m2m100 zostaje dla tłumacza dokumentów. */
async function handleClearLiveModels(sttModelId?: string): Promise<void> {
  await releaseAsr()
  if (typeof caches !== 'undefined') {
    const cache = await caches.open(TRANSFORMERS_CACHE_NAME)
    const keys = await cache.keys()
    const targets = sttModelId ? [sttModelId] : ALL_STT_MODEL_IDS
    await Promise.all(
      keys
        .filter((request) => targets.some((target) => request.url.includes(target)))
        .map((request) => cache.delete(request)),
    )
  }
  post({ type: 'live-models-cleared' })
}

async function handleOcrAndTranslate(
  bytes: ArrayBuffer,
  sourceLang: TranslatorLangCode,
  targetLang: TranslatorLangCode,
  verify: boolean,
  ocrKey: LocalOcrModelKey = activeOcrModelKey,
  mtKey: LocalMtModelKey = activeMtModelKey,
): Promise<void> {
  activeOcrModelKey = ocrKey
  activeMtModelKey = mtKey
  post({ type: 'translator-stage', stage: 'loading-ocr' })
  let engine: LocalOcrEngine
  try {
    engine = await ensureOcrLoaded(true, ocrKey)
  } catch (err) {
    if (isOomOrGpuError(err)) {
      await releaseAllModels()
      post({
        type: 'error',
        code: 'OOM_FALLBACK',
        message: 'Brak pamięci lub wsparcia WebGPU dla większego modelu OCR — przywrócono model domyślny.',
      })
      return
    }
    post({
      type: 'error',
      code: 'OFFLINE_NO_MODELS',
      message: 'Model OCR nie jest jeszcze zapisany na urządzeniu. Kliknij „Pobierz modele”.',
    })
    return
  }

  post({ type: 'translator-stage', stage: 'ocr' })
  post({ type: 'ocr-started' })
  const { text: rawText, pageCount, confidences } = await engine.recognize(new Uint8Array(bytes))

  const normalized = normalizeOcrText(rawText)
  if (!normalized) {
    post({ type: 'ocr-result', text: normalized, pageCount })
    post({
      type: 'error',
      code: 'OCR_EMPTY',
      message: 'Nie wykryto czytelnego tekstu na tym obrazie lub dokumencie.',
    })
    return
  }

  // Niewyraźny OCR (ADR-0061): nieczytelnego tekstu nie tłumaczymy, bo model wymyśliłby treść.
  const { level } = assessOcrQuality({ text: normalized, lang: sourceLang, confidences })
  post({ type: 'ocr-result', text: normalized, pageCount, quality: level })
  if (level === 'unreadable') {
    post({
      type: 'error',
      code: 'OCR_UNCLEAR',
      message: 'Tekst jest nieczytelny. Zrób wyraźniejsze zdjęcie albo popraw rozpoznany tekst ręcznie.',
    })
    return
  }

  await translateChunks(normalized, sourceLang, targetLang, verify, mtKey)
}

workerScope.onmessage = async (event: MessageEvent<TranslatorWorkerRequest>): Promise<void> => {
  const req = event.data
  try {
    if (req.type === 'assistant-chat') {
      assistantModelKey = req.model ?? DEFAULT_ASSISTANT_LOCAL_MODEL
      await assistant.chat(req.id, req.messages, req.maxNewTokens, req.tools)
      return
    }
    if (req.type === 'assistant-stop') {
      assistant.stop(req.id)
      return
    }
    if (req.type === 'check-cache') {
      if (req.sttModelId) activeSttModelId = req.sttModelId
      if (req.ocrModel) activeOcrModelKey = req.ocrModel
      if (req.mtModel) activeMtModelKey = req.mtModel
      const status = await inspectCacheStatus(
        assistantLocalModel(req.model ?? DEFAULT_ASSISTANT_LOCAL_MODEL),
        activeSttModelId,
        activeOcrModelKey,
        activeMtModelKey,
      )
      post({ type: 'cache-status', ...status })
      return
    }
    if (req.type === 'download-models') {
      await runAbortableDownload(() =>
        handleDownloadModels(req.ocrModel ?? activeOcrModelKey, req.mtModel ?? activeMtModelKey),
      )
      return
    }
    if (req.type === 'clear-models') {
      await handleClearModels()
      return
    }
    if (req.type === 'download-verifier') {
      discardVerifierModel = assistantLocalModel(req.model ?? DEFAULT_ASSISTANT_LOCAL_MODEL)
      const model = discardVerifierModel
      await runAbortableDownload(() => handleDownloadVerifier(model))
      return
    }
    if (req.type === 'clear-verifier') {
      await handleClearVerifier(assistantLocalModel(req.model ?? DEFAULT_ASSISTANT_LOCAL_MODEL))
      return
    }
    if (req.type === 'translate-text') {
      await translateChunks(
        req.text,
        req.sourceLang,
        req.targetLang,
        req.verify === true,
        req.mtModel ?? activeMtModelKey,
      )
      return
    }
    if (req.type === 'ocr-and-translate') {
      await handleOcrAndTranslate(
        req.bytes,
        req.sourceLang,
        req.targetLang,
        req.verify === true,
        req.ocrModel ?? activeOcrModelKey,
        req.mtModel ?? activeMtModelKey,
      )
      return
    }
    if (req.type === 'live-start') {
      await handleLiveStart(req.sourceLang, req.sttModelId || STT_MODEL_ID)
      return
    }
    if (req.type === 'live-audio') {
      handleLiveAudio(req.samples, req.sampleRate)
      return
    }
    if (req.type === 'live-stop') {
      await handleLiveStop()
      return
    }
    if (req.type === 'download-live-models') {
      await runAbortableDownload(() => handleDownloadLiveModels(req.sttModelId || STT_MODEL_ID))
      return
    }
    if (req.type === 'download-abort') {
      downloadAbort?.abort()
      return
    }
    if (req.type === 'download-discard') {
      await handleDownloadDiscard(req.kind)
      return
    }
    if (req.type === 'clear-live-models') {
      await handleClearLiveModels(req.sttModelId || STT_MODEL_ID)
      return
    }
  } catch (err) {
    if (isOomOrGpuError(err)) {
      await releaseAllModels()
      post({
        type: 'error',
        code: 'OOM_FALLBACK',
        message: 'Brak pamięci lub wsparcia WebGPU dla wybranego modelu — przywrócono model domyślny.',
      })
      return
    }
    const message = err instanceof Error ? err.message : 'Wystąpił nieoczekiwany błąd lokalnego tłumacza.'
    if (message === 'OFFLINE_NO_MODELS') {
      post({
        type: 'error',
        code: 'OFFLINE_NO_MODELS',
        message: 'Najpierw pobierz modele offline na urządzenie.',
      })
      return
    }
    post({ type: 'error', code: 'RUNTIME_ERROR', message })
  }
}
