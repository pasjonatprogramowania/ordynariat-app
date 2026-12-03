/**
 * Dedykowany Web Worker lokalnego OCR i tłumaczenia ONNX w przeglądarce (ADR-0056).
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
import { env, pipeline } from '@huggingface/transformers'
import {
  OCR_CACHE_NAME,
  TRANSFORMERS_CACHE_NAME,
  TRANSLATION_MODEL_ID,
  formatPercent,
  isAllowedModelUrl,
  normalizeOcrText,
  splitTextIntoChunks,
  type TranslatorLangCode,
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

/** Cienki interfejs silnika OCR (ADR-0056) ułatwiający ewentualną podmianę wag. */
interface LocalOcrEngine {
  recognize(bytes: Uint8Array): Promise<{ text: string; pageCount: number }>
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

async function inspectCacheStatus(): Promise<{ ocrCached: boolean; mtCached: boolean; ready: boolean }> {
  if (typeof caches === 'undefined') {
    return { ocrCached: false, mtCached: false, ready: false }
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

  return { ocrCached, mtCached, ready: ocrCached && mtCached }
}

function createLiteParseOcrEngine(ocria: OcriaNano): LocalOcrEngine {
  return {
    async recognize(bytes: Uint8Array): Promise<{ text: string; pageCount: number }> {
      const parser = LiteParse.withOcriaNano({ ocrEnabled: true, outputFormat: 'text' }, ocria)
      try {
        const result = await parser.parse(bytes)
        return {
          text: result.text ?? '',
          pageCount: result.pages?.length || 1,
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

  const fileTotals = new Map<string, { loaded: number; total: number }>()
  await loadTranslatorPipeline(true, (info) => {
    const fileName = info.file ?? TRANSLATION_MODEL_ID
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
    const mtRatio =
      sumTotal > 0 ? sumLoaded / sumTotal : typeof info.progress === 'number' ? info.progress / 100 : 0
    const fileProgress =
      typeof info.progress === 'number'
        ? Math.max(0, Math.min(100, Math.round(info.progress)))
        : formatPercent(info.loaded ?? 0, info.total ?? 0)
    const overallProgress = Math.max(8, Math.min(99, Math.round(8 + mtRatio * 91)))

    post({
      type: 'download-progress',
      stage: 'mt',
      file: fileName,
      fileProgress,
      overallProgress,
    })
  })

  post({
    type: 'download-progress',
    stage: 'mt',
    file: TRANSLATION_MODEL_ID,
    fileProgress: 100,
    overallProgress: 100,
  })
  post({ type: 'models-ready', downloadedAt: new Date().toISOString() })
}

async function handleClearModels(): Promise<void> {
  if (ocrEngine) {
    ocrEngine.dispose()
    ocrEngine = null
  }
  if (translatorPipeline) {
    await translatorPipeline.dispose?.()
    translatorPipeline = null
  }
  if (typeof caches !== 'undefined') {
    await Promise.all([caches.delete(OCR_CACHE_NAME), caches.delete(TRANSFORMERS_CACHE_NAME)])
  }
  post({ type: 'models-cleared' })
}

async function translateChunks(
  text: string,
  sourceLang: TranslatorLangCode,
  targetLang: TranslatorLangCode,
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
}

async function handleOcrAndTranslate(
  bytes: ArrayBuffer,
  sourceLang: TranslatorLangCode,
  targetLang: TranslatorLangCode,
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
  const { text: rawText, pageCount } = await engine.recognize(new Uint8Array(bytes))

  const normalized = normalizeOcrText(rawText)
  post({ type: 'ocr-result', text: normalized, pageCount })

  if (!normalized) {
    post({
      type: 'error',
      code: 'OCR_EMPTY',
      message: 'Nie wykryto czytelnego tekstu na tym obrazie lub dokumencie.',
    })
    return
  }

  await translateChunks(normalized, sourceLang, targetLang)
}

workerScope.onmessage = async (event: MessageEvent<TranslatorWorkerRequest>): Promise<void> => {
  const req = event.data
  try {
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
    if (req.type === 'translate-text') {
      await translateChunks(req.text, req.sourceLang, req.targetLang)
      return
    }
    if (req.type === 'ocr-and-translate') {
      await handleOcrAndTranslate(req.bytes, req.sourceLang, req.targetLang)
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
