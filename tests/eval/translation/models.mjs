/**
 * Wspólny potok ewaluacji (ADR-0061): ten sam kod co worker przeglądarki
 * (`splitTextIntoChunks`, `verifySegments`, `extractGeneratedText` z `packages/shared`),
 * ale transformers.js w Node (onnxruntime-node, CPU, `q8` jak ścieżka WASM w aplikacji).
 * Wagi w `tests/eval/translation/.cache` (ignorowane przez git).
 */
import { fileURLToPath } from 'node:url'
import { env, pipeline } from '@huggingface/transformers'
import { TRANSLATION_MODEL_ID, splitTextIntoChunks } from '../../../packages/shared/src/translator.ts'
import {
  VERIFIER_MODEL_ID,
  extractGeneratedText,
  verifierGenerationOptions,
  verifySegments,
} from '../../../packages/shared/src/translatorVerifier.ts'

env.cacheDir = fileURLToPath(new URL('./.cache/', import.meta.url))
env.allowLocalModels = false

let translatorPromise = null
let verifierPromise = null
// Tłumaczenie A liczone raz: wariant B weryfikuje dokładnie ten sam przekład.
const translations = new Map()

const loadTranslator = () =>
  (translatorPromise ??= pipeline('translation', TRANSLATION_MODEL_ID, { dtype: 'q8' }))
const loadVerifier = () =>
  (verifierPromise ??= pipeline('text-generation', VERIFIER_MODEL_ID, { dtype: 'q8' }))

/** Wariant A: fragmenty m2m100 jak w workerze. */
export async function translate(text, sourceLang, targetLang) {
  const key = `${sourceLang}>${targetLang}:${text}`
  if (!translations.has(key)) {
    translations.set(
      key,
      (async () => {
        const translator = await loadTranslator()
        const pairs = []
        for (const chunk of splitTextIntoChunks(text, 420)) {
          const output = await translator(chunk, { src_lang: sourceLang, tgt_lang: targetLang })
          const first = Array.isArray(output) ? output[0] : output
          const part = typeof first?.translation_text === 'string' ? first.translation_text.trim() : ''
          pairs.push({ source: chunk, translation: part || chunk })
        }
        return pairs
      })(),
    )
  }
  return translations.get(key)
}

/** Wariant B: przekład A + weryfikator; tekst końcowy = przekład z przyjętymi propozycjami. */
export async function translateAndVerify(text, sourceLang, targetLang) {
  const pairs = await translate(text, sourceLang, targetLang)
  const generator = await loadVerifier()
  const segments = await verifySegments(pairs, {
    sourceLang,
    targetLang,
    generate: async (messages, maxNewTokens) =>
      extractGeneratedText(await generator(messages, verifierGenerationOptions(maxNewTokens))),
  })
  return {
    text: segments
      .map((s) => (s.status === 'suspect' && s.suggestion ? s.suggestion : s.translation))
      .join('\n\n'),
    segments,
  }
}
