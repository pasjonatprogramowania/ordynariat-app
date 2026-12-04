/**
 * Kontrakt opcjonalnego weryfikatora tłumaczeń (ADR-0061).
 *
 * Mały model językowy (Qwen3 0.6B ONNX) ocenia parę źródło–przekład i może zaproponować
 * poprawkę. Tu tylko czysta logika: prompt, parser odpowiedzi z bezpiecznikami
 * i wybór wariantu wag. Zero zależności od Vue i DOM.
 */
import { z } from 'zod'
import type { TranslatorLangCode } from './translator.js'

export const VERIFIER_MODEL_ID = 'onnx-community/Qwen3-0.6B-ONNX'
export const VERIFIER_TOGGLE_STORAGE_KEY = 'ordynariat:local-translator:verify-v1'
export const ESTIMATED_VERIFIER_SIZE_MB = 620

/** Wynik weryfikacji jednego fragmentu. `unchecked` = odpowiedź modelu nieczytelna. */
export type VerifierVerdict =
  { status: 'ok' } | { status: 'suspect'; suggestion: string | null } | { status: 'unchecked' }

/** Fragment po weryfikacji: źródło, przekład m2m100 i werdykt. */
export type VerifiedSegment = { source: string; translation: string } & VerifierVerdict

export interface VerifierChatMessage {
  role: 'system' | 'user'
  content: string
}

// Angielskie nazwy języków z ICU przeglądarki/Node — bez ręcznej listy 80 nazw.
const englishNames = new Intl.DisplayNames(['en'], { type: 'language' })
const languageName = (code: TranslatorLangCode): string => englishNames.of(code) ?? code

/**
 * Prompt po angielsku (małe modele lepiej trzymają się instrukcji), odpowiedź jako JSON.
 * `/no_think` wyłącza tryb rozumowania Qwen3, żeby nie tracić tokenów na telefonie.
 */
export function buildVerifierMessages(
  source: string,
  translation: string,
  sourceLang: TranslatorLangCode,
  targetLang: TranslatorLangCode,
): VerifierChatMessage[] {
  const src = languageName(sourceLang)
  const tgt = languageName(targetLang)
  return [
    {
      role: 'system',
      content: 'You are a careful proofreader of machine translations. Reply with one JSON object only.',
    },
    {
      role: 'user',
      content: [
        `Source (${src}):`,
        source,
        '',
        `Translation (${tgt}):`,
        translation,
        '',
        `Check the translation: it must make logical sense, keep the meaning of the source, use correct ${tgt} grammar and keep every number, time and name.`,
        'If it is correct, reply {"ok":true}.',
        `Otherwise reply {"ok":false,"fix":"<the whole corrected translation in ${tgt}>"}.`,
        '/no_think',
      ].join('\n'),
    },
  ]
}

const verifierReplySchema = z.object({ ok: z.boolean(), fix: z.string().optional() })

/** Pierwszy obiekt JSON w tekście, który się parsuje; null, gdy brak. */
function extractJsonObject(text: string): unknown {
  const start = text.indexOf('{')
  if (start === -1) return null
  for (let end = text.indexOf('}', start); end !== -1; end = text.indexOf('}', end + 1)) {
    try {
      return JSON.parse(text.slice(start, end + 1))
    } catch {
      // Szukamy dalszego `}` — poprawka może go zawierać.
    }
  }
  return null
}

// OCR myli O/o z 0 oraz l/I z 1 obok cyfr („9h3O”). Poprawiamy tylko tokeny złożone z cyfr, separatorów
// godzin i tych liter, żeby nie psuć wzorów i kodów („CO2”, „H2O”) (review r2).
const OCR_NUMBER_TOKEN = /^[\d:.,hOolI–-]+$/
const fixOcrDigits = (text: string): string =>
  text.replace(/\S+/g, (token) => {
    // Nawiasy i kropki wokół („(9h3O).”) nie należą do liczby (review r3).
    const [, lead = '', core = '', tail = ''] = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u.exec(token) ?? []
    if (!OCR_NUMBER_TOKEN.test(core) || !/\d/.test(core)) return token
    return lead + core.replace(/(?<=\d)[Oo]|[Oo](?=\d)/g, '0').replace(/(?<=\d)[lI]|[lI](?=\d)/g, '1') + tail
  })
// Separator tysięcy zależy od języka („1 500”, „1,500”, „1.500”, „1’500”); porównujemy liczby bez niego (review r3).
const joinDigitGroups = (text: string): string =>
  text.replace(/(?<=\d)[ \u00a0\u202f,.'\u2019](?=\d{3}(?!\d))/g, '')
const digitRuns = (text: string): string[] => joinDigitGroups(fixOcrDigits(text)).match(/\d+/g) ?? []
/** Liczba ze źródła musi wystąpić w poprawce jako cała liczba: „9” nie pasuje do „19:00”. */
const hasWholeNumber = (text: string, run: string): boolean =>
  new RegExp(`(?<!\\d)${run}(?!\\d)`).test(joinDigitGroups(text))

/**
 * Parsuje odpowiedź modelu. Bezpieczniki poprawki: niepusta, inna niż przekład,
 * długość 0,5–2× przekładu i każda liczba ze źródła obecna w poprawce. Poprawka, która ich nie
 * spełnia, jest odrzucana, ale fragment pozostaje oznaczony jako wątpliwy.
 */
export function parseVerifierOutput(
  raw: string,
  pair: { source: string; translation: string },
): VerifierVerdict {
  const withoutThinking = raw.replace(/<think>[\s\S]*?<\/think>/g, '')
  if (withoutThinking.includes('<think>')) return { status: 'unchecked' }

  const parsed = verifierReplySchema.safeParse(extractJsonObject(withoutThinking))
  if (!parsed.success) return { status: 'unchecked' }
  if (parsed.data.ok) return { status: 'ok' }

  const fix = parsed.data.fix?.trim() ?? ''
  const translation = pair.translation.trim()
  if (!fix) return { status: 'suspect', suggestion: null }
  if (fix === translation) return { status: 'ok' }

  const ratio = fix.length / Math.max(1, translation.length)
  const keepsNumbers = digitRuns(pair.source).every((run) => hasWholeNumber(fix, run))
  if (ratio < 0.5 || ratio > 2 || !keepsNumbers) return { status: 'suspect', suggestion: null }

  return { status: 'suspect', suggestion: fix }
}

/** Treść odpowiedzi z wyniku `text-generation`: przy wejściu czatowym ostatnia wiadomość. */
export function extractGeneratedText(output: unknown): string {
  const first: unknown = Array.isArray(output) ? output[0] : output
  if (!first || typeof first !== 'object' || !('generated_text' in first)) return ''
  const generated = first.generated_text
  if (typeof generated === 'string') return generated
  if (!Array.isArray(generated)) return ''
  const last: unknown = generated.at(-1)
  return last && typeof last === 'object' && 'content' in last && typeof last.content === 'string'
    ? last.content
    : ''
}

/**
 * Limit nowych tokenów na poprawkę długości przekładu + narzut JSON, maks. 512.
 * Pisma łacińskie ~2,5 znaku na token; pisma bez spacji (CJK, tajski, indyjskie) ~1 znak na token.
 */
export function verifierMaxNewTokens(translation: string): number {
  const charsPerToken = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(translation)
    ? 1
    : 2.5
  return Math.min(512, Math.ceil(translation.length / charsPerToken) + 48)
}

/**
 * Opcje `text-generation` weryfikatora. `enable_thinking: false` trafia do szablonu czatu Qwen3,
 * który wstawia pusty blok `<think></think>` do promptu: sam `/no_think` model 0.6B ignoruje,
 * a dekoder z `skip_special_tokens` gubi `</think>`, więc parser widział niezamknięty blok.
 */
export function verifierGenerationOptions(maxNewTokens: number) {
  return {
    max_new_tokens: maxNewTokens,
    do_sample: false,
    tokenizer_encode_kwargs: { enable_thinking: false },
  }
}

/** WebGPU z `shader-f16` → `q4f16` (mniejszy, szybki); CPU/WASM → `q8` (fp16 niedostępne w WASM). */
export function pickVerifierRuntime(hasWebGpu: boolean): {
  device: 'webgpu' | 'wasm'
  dtype: 'q4f16' | 'q8'
} {
  return hasWebGpu ? { device: 'webgpu', dtype: 'q4f16' } : { device: 'wasm', dtype: 'q8' }
}

export type VerifierRuntime = ReturnType<typeof pickVerifierRuntime>

/**
 * Zapamiętuje wariant jako trwale niedziałający na tym urządzeniu (review r3). Tylko gdy jego pliki były już
 * w cache przed próbą: przerwane pobieranie (sieć) i brak pliku offline to nie awaria wariantu, więc ponowne
 * „Pobierz” musi go spróbować jeszcze raz.
 */
export function rememberVerifierFailure(
  failed: Set<VerifierRuntime['dtype']>,
  attempt: { dtype: VerifierRuntime['dtype']; wasCached: boolean; error: unknown },
): void {
  if (!attempt.wasCached) return
  if (attempt.error instanceof Error && attempt.error.message === 'OFFLINE_NO_MODELS') return
  failed.add(attempt.dtype)
}

/**
 * Kolejność wariantów do załadowania (review r1). `q4f16` tylko na GPU z `shader-f16`; gdy jego załadowanie
 * się nie uda, zostaje `q8` na WASM. Bez pobierania (tłumaczenie offline) tylko warianty z cache.
 */
export function verifierLoadPlan(input: {
  hasF16WebGpu: boolean
  cachedDtypes: ReadonlySet<VerifierRuntime['dtype']>
  allowDownload: boolean
  /** Warianty, których ładowanie już zawiodło w tym workerze: nie próbujemy ich przy każdym sprawdzaniu (review r2). */
  failedDtypes?: ReadonlySet<VerifierRuntime['dtype']>
}): VerifierRuntime[] {
  const plan = (
    input.hasF16WebGpu
      ? [pickVerifierRuntime(true), pickVerifierRuntime(false)]
      : [pickVerifierRuntime(false)]
  ).filter((runtime) => !input.failedDtypes?.has(runtime.dtype))
  return input.allowDownload ? plan : plan.filter((runtime) => input.cachedDtypes.has(runtime.dtype))
}

export interface VerifySegmentsOptions {
  sourceLang: TranslatorLangCode
  targetLang: TranslatorLangCode
  /** Uruchamia model: wiadomości czatu i limit nowych tokenów → surowy tekst odpowiedzi. */
  generate: (messages: VerifierChatMessage[], maxNewTokens: number) => Promise<string>
  onProgress?: (current: number, total: number) => void
}

/**
 * Weryfikuje fragmenty po kolei (jeden model, jedno wywołanie naraz — telefon).
 * Błąd modelu na fragmencie daje `unchecked` i nie przerywa pozostałych.
 */
export async function verifySegments(
  pairs: ReadonlyArray<{ source: string; translation: string }>,
  options: VerifySegmentsOptions,
): Promise<VerifiedSegment[]> {
  const result: VerifiedSegment[] = []
  for (const [index, pair] of pairs.entries()) {
    let verdict: VerifierVerdict = { status: 'unchecked' }
    try {
      const messages = buildVerifierMessages(
        pair.source,
        pair.translation,
        options.sourceLang,
        options.targetLang,
      )
      const raw = await options.generate(messages, verifierMaxNewTokens(pair.translation))
      verdict = parseVerifierOutput(raw, pair)
    } catch {
      // Fragment zostaje `unchecked`; UI pokaże go bez oceny.
    }
    result.push({ source: pair.source, translation: pair.translation, ...verdict })
    options.onProgress?.(index + 1, pairs.length)
  }
  return result
}
