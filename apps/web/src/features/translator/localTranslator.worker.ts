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
import { InterruptableStoppingCriteria, TextStreamer, env, pipeline } from '@huggingface/transformers'
import {
  OCR_CACHE_NAME,
  TRANSFORMERS_CACHE_NAME,
  TRANSLATION_MODEL_ID,
  VERIFIER_MODEL_ID,
  assessOcrQuality,
  extractGeneratedText,
  verifierGenerationOptions,
  formatPercent,
  isAllowedModelUrl,
  normalizeOcrText,
  rememberVerifierFailure,
  verifierLoadPlan,
  splitTextIntoChunks,
  verifySegments,
  visibleAssistantText,
  type TranslatorLangCode,
  type AssistantChatMessage,
  type AssistantErrorCode,
  type VerifierRuntime,
  type TranslatorWorkerRequest,
  type TranslatorWorkerResponse,
} from '@ordynariat/shared'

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
  dispose(): void
}

type TranslationItem = { translation_text?: unknown }

interface TranslatorPipelineLike {
  (
    text: string,
    options: { src_lang: string; tgt_lang: string },
  ): Promise<TranslationItem | TranslationItem[]>
  dispose?: () => Promise<void>
}

interface TextGeneratorLike {
  (
    messages: AssistantChatMessage[],
    options: ReturnType<typeof verifierGenerationOptions> & {
      streamer?: TextStreamer
      stopping_criteria?: InterruptableStoppingCriteria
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
let translatorPipeline: TranslatorPipelineLike | null = null
let verifierPipeline: TextGeneratorLike | null = null
let hasF16WebGpu: boolean | null = null
// Wariant, który nie wstał na tym urządzeniu (np. q4f16 na GPU z wadliwym sterownikiem), nie wraca
// przy każdym sprawdzaniu: odczyt ~570 MB z cache i próba sesji WebGPU kosztują na telefonie (review r2).
const failedVerifierDtypes = new Set<VerifierRuntime['dtype']>()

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
async function cachedVerifierDtypes(): Promise<Set<VerifierRuntime['dtype']>> {
  const cached = new Set<VerifierRuntime['dtype']>()
  if (typeof caches === 'undefined') return cached
  const cache = await caches.open(TRANSFORMERS_CACHE_NAME)
  const urls = (await cache.keys()).map((req) => req.url).filter((url) => url.includes(VERIFIER_MODEL_ID))
  const hasFile = (name: string): boolean => urls.some((url) => url.endsWith(`/${name}`))
  if (!hasFile('config.json') || !hasFile('tokenizer.json')) return cached
  for (const dtype of ['q4f16', 'q8'] as const) {
    if (urls.some((url) => url.endsWith(`/${verifierWeightsFile(dtype)}`))) cached.add(dtype)
  }
  return cached
}

/** Plik wag wariantu w repo HF (`q8` → `_quantized` w Transformers.js). */
const verifierWeightsFile = (dtype: 'q4f16' | 'q8'): string =>
  dtype === 'q4f16' ? 'model_q4f16.onnx' : 'model_quantized.onnx'

// Jeden duży model w pamięci naraz (ADR-0061): telefon z 4 GB RAM nie uniesie obu.
async function releaseTranslator(): Promise<void> {
  if (!translatorPipeline) return
  await translatorPipeline.dispose?.()
  translatorPipeline = null
}

async function releaseVerifier(): Promise<void> {
  if (!verifierPipeline) return
  await verifierPipeline.dispose?.()
  verifierPipeline = null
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

async function inspectCacheStatus(): Promise<{
  ocrCached: boolean
  mtCached: boolean
  ready: boolean
  verifierCached: boolean
}> {
  if (typeof caches === 'undefined') {
    return { ocrCached: false, mtCached: false, ready: false, verifierCached: false }
  }
  const ocrCache = await caches.open(OCR_CACHE_NAME)
  const ocrUrls = (await ocrCache.keys()).map((req) => req.url)
  const ocrCached =
    ocrUrls.some((url) => url.includes('det.onnx')) && ocrUrls.some((url) => url.includes('rec_latin.onnx'))

  const mtCache = await caches.open(TRANSFORMERS_CACHE_NAME)
  const mtUrls = (await mtCache.keys()).map((req) => req.url)
  const mtCached =
    mtUrls.some((url) => url.includes('m2m100_418M') && url.includes('encoder_model')) &&
    mtUrls.some((url) => url.includes('m2m100_418M') && url.includes('decoder_model'))

  // Ten sam plan co przy ładowaniu (review r2): sam q4f16 w cache bez GPU z `shader-f16` nie jest „pobrany”.
  // GPU sondujemy tylko wtedy, gdy w cache jest wyłącznie q4f16.
  const verifierDtypes = await cachedVerifierDtypes()
  const verifierCached =
    verifierLoadPlan({
      hasF16WebGpu: verifierDtypes.has('q4f16') && !verifierDtypes.has('q8') && (await detectF16WebGpu()),
      cachedDtypes: verifierDtypes,
      allowDownload: false,
      failedDtypes: failedVerifierDtypes,
    }).length > 0

  return { ocrCached, mtCached, ready: ocrCached && mtCached, verifierCached }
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

async function ensureOcrLoaded(offlineOnly: boolean): Promise<LocalOcrEngine> {
  if (ocrEngine) return ocrEngine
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
    return ocrEngine
  })
}

async function loadTranslatorPipeline(
  allowDownload: boolean,
  onProgress?: (event: ProgressEventData) => void,
): Promise<TranslatorPipelineLike> {
  if (translatorPipeline) return translatorPipeline
  await releaseVerifier()
  if (!allowDownload) {
    const status = await inspectCacheStatus()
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
  const load = async (): Promise<TranslatorPipelineLike> => {
    const instance = await pipeline('translation', TRANSLATION_MODEL_ID, {
      dtype: 'q8',
      progress_callback: onProgress as ((data: unknown) => void) | undefined,
    })
    return instance as unknown as TranslatorPipelineLike
  }

  translatorPipeline = allowDownload ? await load() : await withOcrCacheFetch(true, load)
  return translatorPipeline
}

/** Ładuje Qwen3 (ADR-0061); offline tylko z cache, bez cichego pobierania. */
async function loadVerifierPipeline(
  allowDownload: boolean,
  onProgress?: (event: ProgressEventData) => void,
): Promise<TextGeneratorLike> {
  if (verifierPipeline) return verifierPipeline
  await releaseTranslator()
  const planInput = {
    hasF16WebGpu: await detectF16WebGpu(),
    cachedDtypes: await cachedVerifierDtypes(),
    allowDownload,
  }
  const plan = verifierLoadPlan({ ...planInput, failedDtypes: failedVerifierDtypes })
  if (plan.length === 0) {
    // Wagi są, ale każdy wariant już zawiódł na tym urządzeniu: to nie jest brak pobrania.
    if (verifierLoadPlan(planInput).length > 0) throw new VerifierRuntimeFailedError()
    throw new VerifierNotDownloadedError()
  }
  let lastError: unknown = null
  for (const { device, dtype } of plan) {
    const load = async (): Promise<TextGeneratorLike> => {
      const instance = await pipeline('text-generation', VERIFIER_MODEL_ID, {
        device,
        dtype,
        progress_callback: onProgress as ((data: unknown) => void) | undefined,
      })
      return instance as unknown as TextGeneratorLike
    }
    try {
      verifierPipeline = allowDownload ? await load() : await withOcrCacheFetch(true, load)
      return verifierPipeline
    } catch (error) {
      lastError = error // np. q4f16 nie wstał na tym GPU → następny wariant
      rememberVerifierFailure(failedVerifierDtypes, {
        dtype,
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
  stage: 'mt' | 'verifier',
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

async function handleDownloadModels(): Promise<void> {
  post({
    type: 'download-progress',
    stage: 'ocr',
    file: 'OCRia-nano-1 (latin)',
    fileProgress: 10,
    overallProgress: 2,
  })

  await ensureOcrLoaded(false)

  post({
    type: 'download-progress',
    stage: 'ocr',
    file: 'OCRia-nano-1 (latin)',
    fileProgress: 100,
    overallProgress: 8,
  })

  await loadTranslatorPipeline(true, trackDownloadProgress('mt', TRANSLATION_MODEL_ID, 8, 99))

  post({
    type: 'download-progress',
    stage: 'mt',
    file: TRANSLATION_MODEL_ID,
    fileProgress: 100,
    overallProgress: 100,
  })
  post({ type: 'models-ready', downloadedAt: new Date().toISOString() })
}

async function handleDownloadVerifier(): Promise<void> {
  await cacheLocalRuntimeAssets()
  post({
    type: 'download-progress',
    stage: 'verifier',
    file: VERIFIER_MODEL_ID,
    fileProgress: 0,
    overallProgress: 0,
  })
  await loadVerifierPipeline(true, trackDownloadProgress('verifier', VERIFIER_MODEL_ID, 0, 99))
  post({ type: 'verifier-ready' })
}

/** Usuwa tylko wpisy weryfikatora; m2m100 we wspólnym `transformers-cache` zostaje. */
async function handleClearVerifier(): Promise<void> {
  await releaseVerifier()
  if (typeof caches !== 'undefined') {
    const cache = await caches.open(TRANSFORMERS_CACHE_NAME)
    const keys = await cache.keys()
    await Promise.all(
      keys.filter((req) => req.url.includes(VERIFIER_MODEL_ID)).map((req) => cache.delete(req)),
    )
  }
  post({ type: 'verifier-cleared' })
}

async function handleClearModels(): Promise<void> {
  if (ocrEngine) {
    ocrEngine.dispose()
    ocrEngine = null
  }
  await releaseTranslator()
  await releaseVerifier()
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
): Promise<void> {
  const chunks = splitTextIntoChunks(text, 420)
  if (!chunks.length) {
    post({
      type: 'error',
      code: 'OCR_EMPTY',
      message: 'Brak tekstu do przetłumaczenia.',
    })
    return
  }

  let translator: TranslatorPipelineLike
  try {
    translator = await loadTranslatorPipeline(false)
  } catch {
    post({
      type: 'error',
      code: 'OFFLINE_NO_MODELS',
      message: 'Modele offline nie są jeszcze pobrane na tym urządzeniu. Kliknij „Pobierz modele”.',
    })
    return
  }

  const translatedChunks: string[] = []
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i] ?? ''
    const output = await translator(chunk, {
      src_lang: sourceLang,
      tgt_lang: targetLang,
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

  const segments = await verifySegments(pairs, {
    sourceLang,
    targetLang,
    generate: async (messages, maxNewTokens) =>
      extractGeneratedText(await generator(messages, verifierGenerationOptions(maxNewTokens))),
    onProgress: (current, total) => post({ type: 'verify-progress', current, total }),
  })
  post({ type: 'verify-result', segments })
}

/** Trwające odpowiedzi asystenta: Stop przerywa generowanie przez kryterium zatrzymania. */
const assistantRuns = new Map<string, InterruptableStoppingCriteria>()

const ASSISTANT_ERRORS: Record<AssistantErrorCode, string> = {
  NOT_DOWNLOADED: 'Model asystenta nie jest pobrany na tym urządzeniu. Pobierz go na ekranie asystenta.',
  RUNTIME_FAILED: 'Model asystenta nie działa na tym urządzeniu. Możesz użyć OpenRoutera.',
  RUNTIME_ERROR: 'Model lokalny przerwał odpowiedź. Spróbuj ponownie albo użyj OpenRoutera.',
}

/** Asystent na wspólnym Qwen3 (ADR-0064 pkt 2): tylko z cache, tekst strumieniowany bez bloku `<think>`. */
async function handleAssistantChat(
  id: string,
  messages: AssistantChatMessage[],
  maxNewTokens: number,
): Promise<void> {
  const fail = (code: AssistantErrorCode): void =>
    post({ type: 'assistant-error', id, code, message: ASSISTANT_ERRORS[code] })
  let generator: TextGeneratorLike
  try {
    generator = await loadVerifierPipeline(false)
  } catch (error) {
    if (error instanceof VerifierNotDownloadedError) fail('NOT_DOWNLOADED')
    else if (error instanceof VerifierRuntimeFailedError) fail('RUNTIME_FAILED')
    else fail('RUNTIME_ERROR')
    return
  }
  const stopping = new InterruptableStoppingCriteria()
  assistantRuns.set(id, stopping)
  let raw = ''
  let sent = 0
  const streamer = new TextStreamer(generator.tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (text: string) => {
      raw += text
      const visible = visibleAssistantText(raw)
      if (visible.length <= sent) return
      post({ type: 'assistant-delta', id, text: visible.slice(sent) })
      sent = visible.length
    },
  })
  try {
    await generator(messages, {
      ...verifierGenerationOptions(maxNewTokens),
      streamer,
      stopping_criteria: stopping,
    })
    post({ type: 'assistant-done', id })
  } catch {
    fail('RUNTIME_ERROR')
  } finally {
    assistantRuns.delete(id)
  }
}

async function handleOcrAndTranslate(
  bytes: ArrayBuffer,
  sourceLang: TranslatorLangCode,
  targetLang: TranslatorLangCode,
  verify: boolean,
): Promise<void> {
  let engine: LocalOcrEngine
  try {
    engine = await ensureOcrLoaded(true)
  } catch {
    post({
      type: 'error',
      code: 'OFFLINE_NO_MODELS',
      message: 'Model OCR nie jest jeszcze zapisany na urządzeniu. Kliknij „Pobierz modele”.',
    })
    return
  }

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

  await translateChunks(normalized, sourceLang, targetLang, verify)
}

workerScope.onmessage = async (event: MessageEvent<TranslatorWorkerRequest>): Promise<void> => {
  const req = event.data
  try {
    if (req.type === 'assistant-chat') {
      await handleAssistantChat(req.id, req.messages, req.maxNewTokens)
      return
    }
    if (req.type === 'assistant-stop') {
      assistantRuns.get(req.id)?.interrupt()
      return
    }
    if (req.type === 'check-cache') {
      const status = await inspectCacheStatus()
      post({ type: 'cache-status', ...status })
      return
    }
    if (req.type === 'download-models') {
      await handleDownloadModels()
      return
    }
    if (req.type === 'clear-models') {
      await handleClearModels()
      return
    }
    if (req.type === 'download-verifier') {
      await handleDownloadVerifier()
      return
    }
    if (req.type === 'clear-verifier') {
      await handleClearVerifier()
      return
    }
    if (req.type === 'translate-text') {
      await translateChunks(req.text, req.sourceLang, req.targetLang, req.verify === true)
      return
    }
    if (req.type === 'ocr-and-translate') {
      await handleOcrAndTranslate(req.bytes, req.sourceLang, req.targetLang, req.verify === true)
    }
  } catch (err) {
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
