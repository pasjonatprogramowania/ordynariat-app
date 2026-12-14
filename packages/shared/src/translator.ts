/**
 * Kontrakt lokalnego tłumaczenia dokumentów ONNX (ADR-0059).
 *
 * Czysta logika współdzielona przez Web Worker i UI: stałe modeli, protokół
 * wiadomości, normalizacja tekstu OCR, dzielenie na fragmenty oraz bezpieczna
 * walidacja plików i adresów wag. Zero zależności od Vue i DOM.
 */
import type { AssistantChatMessage, AssistantToolSpec } from './assistant.js'
import type { LiveSourceLang, LiveSubtitle } from './liveTranslation.js'
import { z } from 'zod'
import type { OcrQualityLevel } from './ocrQuality.js'
import type { VerifiedSegment } from './translatorVerifier.js'
import type { AssistantLocalModelKey, LocalMtModelKey, LocalOcrModelKey } from './localModels.js'

/**
 * Języki tłumacza: część wspólna m2m100 (100 kodów z `tokenizer_config.json`) i Qwen3
 * (119 języków i dialektów, https://qwenlm.github.io/blog/qwen3/), żeby weryfikator rozumiał
 * każdą parę (ADR-0061). Pierwsze siedem to języki pielgrzymek; dla nich jest też heurystyka OCR.
 */
export const TRANSLATOR_LANGUAGES = [
  'fr',
  'pl',
  'en',
  'de',
  'it',
  'es',
  'uk',
  'af',
  'ar',
  'ast',
  'az',
  'ba',
  'be',
  'bg',
  'bn',
  'bs',
  'ca',
  'ceb',
  'cs',
  'cy',
  'da',
  'el',
  'et',
  'fa',
  'fi',
  'ga',
  'gl',
  'gu',
  'he',
  'hi',
  'hr',
  'ht',
  'hu',
  'hy',
  'id',
  'ilo',
  'is',
  'ja',
  'jv',
  'ka',
  'kk',
  'km',
  'kn',
  'ko',
  'lb',
  'lo',
  'lt',
  'lv',
  'mk',
  'ml',
  'mr',
  'ms',
  'my',
  'ne',
  'nl',
  'no',
  'oc',
  'or',
  'pa',
  'pt',
  'ro',
  'ru',
  'sd',
  'si',
  'sk',
  'sl',
  'sq',
  'sr',
  'su',
  'sv',
  'sw',
  'ta',
  'th',
  'tl',
  'tr',
  'ur',
  'uz',
  'vi',
  'yi',
  'zh',
] as const
export type TranslatorLangCode = (typeof TRANSLATOR_LANGUAGES)[number]

export const OCR_MODEL_ID = 'llamaindex/OCRia-nano-1'
export const TRANSLATION_MODEL_ID = 'Xenova/m2m100_418M'
export const OCR_CACHE_NAME = 'ordynariat-onnx-ocr-v1'
export const TRANSFORMERS_CACHE_NAME = 'transformers-cache'
export const TRANSLATOR_STORAGE_KEY = 'ordynariat:local-translator:models-v1'
export const ESTIMATED_MODELS_SIZE_MB = 605
export const MAX_TRANSLATOR_FILE_BYTES = 25 * 1024 * 1024

export type TranslatorFileKind = 'image' | 'pdf' | 'text'

export interface StoredModelsMeta {
  ocrModel: string
  mtModel: string
  downloadedAt: string
}

export type TranslatorWorkerRequest =
  | {
      type: 'check-cache'
      model?: AssistantLocalModelKey
      sttModelId?: string
      ocrModel?: LocalOcrModelKey
      mtModel?: LocalMtModelKey
    }
  /** Asystent na wspólnym Qwen3 weryfikatora (ADR-0064 pkt 2); tylko z cache, bez pobierania. */
  | {
      type: 'assistant-chat'
      id: string
      messages: AssistantChatMessage[]
      maxNewTokens: number
      /** Narzędzia lokalne (ADR-0077). Bez `web_search`: rozmowa w trybie lokalnym nie opuszcza urządzenia (ADR-0064). */
      tools?: AssistantToolSpec[]
      model?: AssistantLocalModelKey
    }
  | { type: 'assistant-stop'; id: string }
  | { type: 'download-models'; ocrModel?: LocalOcrModelKey; mtModel?: LocalMtModelKey }
  | { type: 'clear-models'; ocrModel?: LocalOcrModelKey; mtModel?: LocalMtModelKey }
  | { type: 'download-verifier'; model?: AssistantLocalModelKey }
  | { type: 'clear-verifier'; model?: AssistantLocalModelKey }
  | {
      type: 'ocr-and-translate'
      bytes: ArrayBuffer
      kind: 'image' | 'pdf'
      sourceLang: TranslatorLangCode
      targetLang: TranslatorLangCode
      /** Tylko gdy przełącznik włączony i weryfikator pobrany (ADR-0061). */
      verify?: true
      ocrModel?: LocalOcrModelKey
      mtModel?: LocalMtModelKey
    }
  | {
      type: 'translate-text'
      text: string
      sourceLang: TranslatorLangCode
      targetLang: TranslatorLangCode
      verify?: true
      mtModel?: LocalMtModelKey
    }
  /** Tryb mszy (ADR-0069): jeden strumień audio 16 kHz mono, bez zapisu na dysk. */
  | { type: 'live-start'; sourceLang: LiveSourceLang; targetLang: 'pl'; sttModelId?: string }
  | { type: 'live-audio'; samples: ArrayBuffer; sampleRate: number }
  | { type: 'live-stop' }
  | { type: 'download-live-models'; sttModelId?: string }
  | { type: 'clear-live-models'; sttModelId?: string }
  /** Zatrzymuje trwające pobieranie (ADR-0073); kompletne pliki zostają w cache. */
  | { type: 'download-abort' }
  /** Usuwa pliki przerwanego pobierania danego rodzaju (ADR-0073). */
  | { type: 'download-discard'; kind: ModelDownloadKind }

/** Rodzaj pobierania modeli offline (ADR-0073). */
export type ModelDownloadKind = 'translator' | 'verifier' | 'live'

/** Kody błędów workera; `OCR_UNCLEAR` — tekst nieczytelny, tłumaczenie wstrzymane (ADR-0061). */
export type TranslatorErrorCode =
  'OFFLINE_NO_MODELS' | 'OCR_EMPTY' | 'OCR_UNCLEAR' | 'OOM_FALLBACK' | 'RUNTIME_ERROR'

/** `NOT_DOWNLOADED`: brak wag w cache; `RUNTIME_FAILED`: żaden wariant nie wstał na tym urządzeniu. */
export type AssistantErrorCode = 'NOT_DOWNLOADED' | 'RUNTIME_FAILED' | 'OOM_FALLBACK' | 'RUNTIME_ERROR'

/** Faza pracy asystenta AI widoczna w interfejsie użytkownika. */
export type AssistantPhase = 'idle' | 'loading' | 'thinking' | 'tool-call' | 'responding'

/** Etap pracy lokalnego tłumacza dokumentów i weryfikatora. */
export type TranslatorStage =
  'loading-ocr' | 'ocr' | 'loading-mt' | 'translating' | 'loading-verifier' | 'verifying'

/** Etap pracy tłumacza mszy na żywo (STT + MT). */
export type LiveStage = 'loading-stt' | 'loading-mt' | 'transcribing' | 'translating'

export type TranslatorWorkerResponse =
  | { type: 'assistant-status'; id: string; phase: Exclude<AssistantPhase, 'idle'>; toolName?: string }
  | { type: 'assistant-delta'; id: string; text: string }
  | { type: 'assistant-done'; id: string }
  | { type: 'assistant-error'; id: string; code: AssistantErrorCode; message: string }
  | {
      type: 'assistant-tool-call'
      id: string
      toolCallId: string
      name: string
      args: Record<string, unknown>
    }
  | {
      type: 'cache-status'
      ocrCached: boolean
      mtCached: boolean
      ready: boolean
      verifierCached?: boolean
      /** Whisper-base jest w cache — wymagany w trybie „Msza”. */
      sttCached?: boolean
    }
  | {
      type: 'download-progress'
      stage: 'ocr' | 'mt' | 'verifier' | 'stt'
      file: string
      fileProgress: number
      overallProgress: number
    }
  | { type: 'models-ready'; downloadedAt: string }
  | { type: 'models-cleared' }
  | { type: 'translator-stage'; stage: TranslatorStage }
  | { type: 'ocr-started' }
  | { type: 'ocr-result'; text: string; pageCount: number; quality?: OcrQualityLevel }
  | {
      type: 'translate-progress'
      currentChunk: number
      totalChunks: number
      partialText: string
    }
  | { type: 'translate-result'; translatedText: string }
  | { type: 'verifier-ready' }
  | { type: 'verifier-cleared' }
  | { type: 'verify-progress'; current: number; total: number }
  | { type: 'verify-result'; segments: VerifiedSegment[] }
  | { type: 'verify-error'; message: string; verifierUsable?: boolean }
  | { type: 'live-stage'; stage: LiveStage | null }
  | { type: 'live-ready'; sttCached: boolean; mtCached: boolean }
  | { type: 'live-segment'; subtitle: LiveSubtitle }
  | { type: 'live-dropped'; count: number }
  | { type: 'live-stopped' }
  | { type: 'live-error'; message: string; code?: TranslatorErrorCode }
  | { type: 'live-models-ready' }
  | { type: 'live-models-cleared' }
  | { type: 'download-aborted' }
  | { type: 'download-discarded'; kind: ModelDownloadKind }
  | {
      type: 'error'
      message: string
      code?: TranslatorErrorCode
    }

/**
 * Porządkuje surowy wynik OCR: ujednolica końce linii, usuwa końcowe spacje,
 * zwija nadmiar pustych linii do jednej przerwy akapitu i przycina całość.
 */
export function normalizeOcrText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * Dzieli tekst na fragmenty mieszczące się w limicie znaków silnika
 * tłumaczenia, zachowując akapity, a w razie potrzeby granice zdań i słów.
 */
export function splitTextIntoChunks(text: string, maxChars = 420): string[] {
  const normalized = normalizeOcrText(text)
  if (!normalized) return []

  const chunks: string[] = []
  for (const paragraph of normalized.split('\n\n')) {
    if (paragraph.length <= maxChars) {
      chunks.push(paragraph)
    } else {
      chunks.push(...splitParagraph(paragraph, maxChars))
    }
  }
  return chunks
}

/** Pakuje zdania w limicie, a zbyt długie zdania dzieli po słowach. */
function splitParagraph(paragraph: string, maxChars: number): string[] {
  const sentences = paragraph
    .split(/(?<=[.!?…])\s+|(?<=[。！？])|\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0)

  const chunks: string[] = []
  let current = ''

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (current) chunks.push(current)
      current = ''
      chunks.push(...splitSentence(sentence, maxChars))
      continue
    }

    if (!current) {
      current = sentence
    } else if (current.length + 1 + sentence.length <= maxChars) {
      current += ` ${sentence}`
    } else {
      chunks.push(current)
      current = sentence
    }
  }

  if (current) chunks.push(current)
  return chunks
}

/** Dzieli pojedyncze zdanie po spacjach; słowo dłuższe od limitu tnie ostro. */
function splitSentence(sentence: string, maxChars: number): string[] {
  const chunks: string[] = []
  let current = ''

  for (const word of sentence.split(/\s+/).filter((token) => token.length > 0)) {
    if (word.length > maxChars) {
      if (current) chunks.push(current)
      current = ''
      for (let index = 0; index < word.length; index += maxChars) {
        chunks.push(word.slice(index, index + maxChars))
      }
      continue
    }

    if (!current) {
      current = word
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`
    } else {
      chunks.push(current)
      current = word
    }
  }

  if (current) chunks.push(current)
  return chunks
}

const IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/bmp', 'image/gif'])
const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif']
const TEXT_MIME_TYPES = new Set(['text/plain', 'text/markdown'])
const TEXT_EXTENSIONS = ['.txt', '.md']

/**
 * Sprawdza rozmiar i rozpoznaje typ pliku po MIME lub rozszerzeniu.
 * Kolejność: obraz, PDF, tekst.
 */
export function validateTranslatorFile(file: {
  name: string
  type: string
  size: number
}): { ok: true; kind: TranslatorFileKind } | { ok: false; reason: 'empty' | 'tooLarge' | 'unsupported' } {
  if (file.size <= 0) return { ok: false, reason: 'empty' }
  if (file.size > MAX_TRANSLATOR_FILE_BYTES) return { ok: false, reason: 'tooLarge' }

  const kind = detectFileKind(file)
  return kind ? { ok: true, kind } : { ok: false, reason: 'unsupported' }
}

function detectFileKind(file: { name: string; type: string }): TranslatorFileKind | null {
  const mime = file.type.toLowerCase()
  const name = file.name.toLowerCase()

  if (IMAGE_MIME_TYPES.has(mime) || IMAGE_EXTENSIONS.some((ext) => name.endsWith(ext))) {
    return 'image'
  }
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'pdf'
  if (TEXT_MIME_TYPES.has(mime) || TEXT_EXTENSIONS.some((ext) => name.endsWith(ext))) return 'text'
  return null
}

/**
 * Przepuszcza wyłącznie HTTPS z huggingface.co lub subdomen hf.co —
 * zapobiega pobraniu wag z obcej domeny (np. `huggingface.co.evil.com`).
 */
export function isAllowedModelUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl)
    if (url.protocol !== 'https:') return false
    const hostname = url.hostname.toLowerCase()
    return hostname === 'huggingface.co' || hostname.endsWith('.hf.co')
  } catch {
    return false
  }
}

/** Bezpieczny procent postępu: liczba całkowita 0..100, 0 dla złych danych. */
export function formatPercent(loaded: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0
  const percent = Math.min(100, Math.max(0, Math.round((loaded / total) * 100)))
  return Number.isInteger(percent) ? percent : 0
}

export const storedModelsMetaSchema = z.object({
  ocrModel: z.string(),
  mtModel: z.string(),
  downloadedAt: z.string(),
})

/** Parsuje metadane z localStorage; null zamiast wyjątku przy złych danych. */
export function parseStoredModelsMeta(raw: string | null): StoredModelsMeta | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    const result = storedModelsMetaSchema.safeParse(parsed)
    return result.success ? result.data : null
  } catch {
    return null
  }
}
