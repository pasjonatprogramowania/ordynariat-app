/**
 * Benchmark trybu online transmisji mszy (issue #583, część A).
 *
 * Providerzy uruchamiani tylko wtedy, gdy w środowisku jest ich klucz (klucze NIGDY nie trafiają
 * do plików ani wyników):
 * - Cloudflare Workers AI (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`, ADR-0080):
 *   STT `@cf/openai/whisper-large-v3-turbo`, MT `@cf/google/gemma-4-26b-a4b-it` (glosariusz w prompcie)
 *   i `@cf/meta/m2m100-1.2b` (bez glosariusza, punkt odniesienia).
 * - OpenRouter (`OPENROUTER_API_KEY`): MT `tencent/hy-mt2-7b` i `google/gemini-2.5-flash-lite`.
 * Soniox i Inworld wymagają kluczy, których repo nie ma — patrz docs/benchmarks/live-mass-broadcast.md.
 *
 * Uruchomienie: BENCH_AUDIO=… BENCH_OUT=… node tests/eval/live-mass/online.mjs
 * Wyjście: BENCH_OUT/online.json oraz BENCH_OUT/reference-<plik>.txt (transkrypcja Whisper large
 * v3 turbo, używana przez local.mjs jako przybliżona referencja WER dla nagrań bez napisów).
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import {
  buildTranslationPrompt,
  percentile,
  readWavPcm16,
  splitUtterances,
  wordErrorRate,
  writeWavPcm16,
} from './lib.mjs'
import { chrfPlusPlus } from './chrf.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const AUDIO = process.env.BENCH_AUDIO
const OUT = process.env.BENCH_OUT
if (!AUDIO || !OUT) throw new Error('Ustaw BENCH_AUDIO i BENCH_OUT')
const MAX_UTTERANCES = Number(process.env.BENCH_MAX_UTTERANCES ?? 8)
const SILENCE_MS = 500
const {
  CLOUDFLARE_ACCOUNT_ID: cfAccount,
  CLOUDFLARE_API_TOKEN: cfToken,
  OPENROUTER_API_KEY: orKey,
} = process.env

async function cfRun(model, input) {
  const t0 = performance.now()
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/${model}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(120_000),
  })
  const body = await res.json()
  if (!body.success) throw new Error(`${model}: ${JSON.stringify(body.errors).slice(0, 300)}`)
  return { result: body.result, ms: performance.now() - t0 }
}

const stt = {
  'cf-whisper-large-v3-turbo': async (wav, lang) => {
    const { result, ms } = await cfRun('@cf/openai/whisper-large-v3-turbo', {
      audio: wav.toString('base64'),
      language: lang,
    })
    return { text: (result.text ?? '').trim(), ms }
  },
}

const LANGS = { fr: 'french', it: 'italian', pl: 'polish' }
const mt = {
  'cf-gemma-4-26b-a4b': async (text, lang) => {
    const { result, ms } = await cfRun('@cf/google/gemma-4-26b-a4b-it', {
      messages: [{ role: 'user', content: buildTranslationPrompt(text, lang) }],
      max_tokens: 400,
      temperature: 0.2,
      // Gemma 4 domyślnie „myśli” (7–15 s, pusta treść przy limicie tokenów) — do tłumaczenia na żywo wyłączamy.
      chat_template_kwargs: { enable_thinking: false },
    })
    const content = result.response ?? result.choices?.[0]?.message?.content ?? ''
    return { text: String(content).trim(), ms }
  },
  'cf-m2m100-1.2b': async (text, lang) => {
    const { result, ms } = await cfRun('@cf/meta/m2m100-1.2b', {
      text,
      source_lang: LANGS[lang],
      target_lang: 'polish',
    })
    return { text: (result.translated_text ?? '').trim(), ms }
  },
}

if (orKey) {
  for (const model of ['tencent/hy-mt2-7b', 'google/gemini-2.5-flash-lite']) {
    mt[`openrouter-${model}`] = async (text, lang) => {
      const t0 = performance.now()
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${orKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: buildTranslationPrompt(text, lang) }],
          max_tokens: 400,
        }),
        signal: AbortSignal.timeout(60_000),
      })
      const body = await res.json()
      return { text: body.choices?.[0]?.message?.content?.trim() ?? '', ms: performance.now() - t0 }
    }
  }
}

async function main() {
  if (!cfAccount || !cfToken) {
    console.log('Brak CLOUDFLARE_ACCOUNT_ID/CLOUDFLARE_API_TOKEN — pomijam Workers AI.')
    return
  }
  mkdirSync(OUT, { recursive: true })
  const refFr = readFileSync(path.join(here, 'data', 'fr_reading.txt'), 'utf8').trim()
  const refPl = readFileSync(path.join(here, 'data', 'pl_reading.txt'), 'utf8').trim()
  const result = { date: new Date().toISOString(), stt: Object.keys(stt), mt: Object.keys(mt), files: [] }
  const files = readdirSync(AUDIO)
    .filter((f) => f.endsWith('.16k.wav'))
    .sort()
  for (const file of files) {
    const lang = file.match(/_(fr|it|es|pt|de|en)[._]/)?.[1] ?? 'fr'
    const { sampleRate, samples: pcm } = readWavPcm16(readFileSync(path.join(AUDIO, file)))
    const utterances = splitUtterances(pcm, sampleRate, { silenceMs: SILENCE_MS })
    for (const [sttName, runStt] of Object.entries(stt)) {
      // Pełna transkrypcja wypowiedziami (limit rozmiaru żądania) → referencja dla local.mjs.
      const heard = []
      for (const u of utterances)
        heard.push(await runStt(writeWavPcm16(pcm.subarray(u.start, u.end), sampleRate), lang))
      const transcript = heard
        .map((h) => h.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
      writeFileSync(path.join(OUT, `reference-${file}.txt`), transcript)
      const entry = { file, lang, stt: sttName, transcript, mt: {} }
      if (file.startsWith('synthetic-reading')) entry.werVsReference = wordErrorRate(refFr, transcript)
      for (const [mtName, runMt] of Object.entries(mt)) {
        const rows = []
        const translations = []
        let errors = 0
        for (const [index, a] of heard.slice(0, MAX_UTTERANCES).entries()) {
          if (!a.text) continue
          // Błąd providera (np. przejściowe 8007 Workers AI) liczymy, zamiast przerywać cały pomiar.
          const m = await runMt(a.text, lang).catch((error) => {
            errors++
            console.error(`${mtName}: ${String(error.message).slice(0, 160)}`)
            return null
          })
          if (!m) continue
          translations.push(m.text)
          rows.push({ index, asrMs: a.ms, mtMs: m.ms, source: a.text, translation: m.text })
        }
        const pick = (key) => rows.map((r) => r[key])
        entry.mt[mtName] = {
          utterances: rows.length,
          errors,
          p50: { asrMs: percentile(pick('asrMs'), 50), mtMs: percentile(pick('mtMs'), 50) },
          p95: { asrMs: percentile(pick('asrMs'), 95), mtMs: percentile(pick('mtMs'), 95) },
          chrfVsReference: file.startsWith('synthetic-reading')
            ? chrfPlusPlus(translations.join(' '), refPl)
            : undefined,
          rows,
        }
        console.log(
          `${file} ${sttName} → ${mtName}: ASR p50 ${Math.round(entry.mt[mtName].p50.asrMs ?? 0)} ms, MT p50 ${Math.round(entry.mt[mtName].p50.mtMs ?? 0)} ms`,
        )
      }
      result.files.push(entry)
    }
  }
  writeFileSync(path.join(OUT, 'online.json'), JSON.stringify(result, null, 2))
}

await main()
