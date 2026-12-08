import path from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { pipeline } from '@huggingface/transformers'

/**
 * Benchmark STT + MT dla trybu mszy (issue #409).
 * Wejście: plik surowych próbek f32le 16 kHz mono (ffmpeg: -f f32le -ar 16000 -ac 1).
 * Uruchomienie: node tests/eval/live-translation/bench.mjs [audio.f32]
 */
const dir = process.env.LIVE_BENCH_DIR ?? path.join(process.cwd(), 'tests/eval/live-translation/data')
const audioPath = process.argv[2] ?? path.join(dir, 'reading.f32')
const raw = readFileSync(audioPath)
const audio = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength))
const refFr = readFileSync(path.join(dir, 'fr_reading.txt'), 'utf8').trim()
const refPl = readFileSync(path.join(dir, 'pl_reading.txt'), 'utf8').trim()
const short = audio.slice(0, 16000 * 6)
const results = []

const asrModels = [
  ['onnx-community/whisper-tiny', 'q8'],
  ['onnx-community/whisper-base', 'q8'],
  ['onnx-community/whisper-small', 'q8'],
]

async function runAsr(model, dtype, input, label, withWer = true) {
  const t0 = performance.now()
  const asr = await pipeline('automatic-speech-recognition', model, { dtype })
  const loadSec = (performance.now() - t0) / 1000
  const t1 = performance.now()
  const out = await asr(input, {
    language: 'fr',
    task: 'transcribe',
    max_new_tokens: 128,
    no_repeat_ngram_size: 3,
  })
  const asrSec = (performance.now() - t1) / 1000
  const text = (Array.isArray(out) ? out.map((x) => x.text).join(' ') : out.text).trim()
  const audioSec = input.length / 16000
  const row = {
    kind: 'asr',
    label,
    model,
    dtype,
    audioSec,
    loadSec,
    asrSec,
    rtf: asrSec / audioSec,
    wer: withWer ? wordErrorRate(refFr, text) : null,
    peakRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
    text,
  }
  results.push(row)
  console.log(JSON.stringify(row))
  await asr.dispose?.()
  return row
}

for (const [model, dtype] of asrModels) {
  await runAsr(model, dtype, audio, 'reading-26s')
  await runAsr(model, dtype, short, 'reading-6s', false)
}

const t2 = performance.now()
const mt = await pipeline('translation', 'Xenova/m2m100_418M', { dtype: 'q8' })
const loadMtSec = (performance.now() - t2) / 1000
const sentences = refFr.split(/(?<=[.!?])\s+/)
const mtStarted = performance.now()
const translations = []
for (const sentence of sentences) {
  const out = await mt(sentence, { src_lang: 'fr', tgt_lang: 'pl' })
  const first = Array.isArray(out) ? out[0] : out
  translations.push(first.translation_text?.trim() ?? '')
}
const mtSec = (performance.now() - mtStarted) / 1000
const translated = translations.join(' ')
const row = {
  kind: 'mt',
  model: 'Xenova/m2m100_418M',
  dtype: 'q8',
  loadSec: loadMtSec,
  mtSec,
  peakRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
  chrf: chrf(refPl, translated),
  translation: translated,
  reference: refPl,
}
results.push(row)
console.log(JSON.stringify(row))
const resultsPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '.bench-results.json')
writeFileSync(resultsPath, JSON.stringify(results, null, 2))

function normalize(s) {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9' ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function wordErrorRate(reference, hypothesis) {
  const r = normalize(reference).split(' ')
  const h = normalize(hypothesis).split(' ')
  const dp = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)])
  for (let j = 0; j <= h.length; j += 1) dp[0][j] = j
  for (let i = 1; i <= r.length; i += 1) {
    for (let j = 1; j <= h.length; j += 1) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1),
      )
    }
  }
  return dp[r.length][h.length] / Math.max(1, r.length)
}

function chrf(reference, hypothesis, n = 6, beta = 2) {
  const score = (ref, hyp) => {
    const counts = new Map()
    for (let i = 0; i < ref.length; i += 1)
      for (let k = 1; k <= n; k += 1) {
        if (i + k > ref.length) break
        const g = ref.slice(i, i + k)
        counts.set(g, (counts.get(g) ?? 0) + 1)
      }
    let hit = 0
    let total = 0
    for (let i = 0; i < hyp.length; i += 1)
      for (let k = 1; k <= n; k += 1) {
        if (i + k > hyp.length) break
        total += 1
        const g = hyp.slice(i, i + k)
        const c = counts.get(g) ?? 0
        if (c > 0) {
          hit += 1
          counts.set(g, c - 1)
        }
      }
    return { hit, total }
  }
  if (!reference.length || !hypothesis.length) return 0
  const r = score(normalize(reference).replace(/ /g, ''), normalize(hypothesis).replace(/ /g, ''))
  const h = score(normalize(hypothesis).replace(/ /g, ''), normalize(reference).replace(/ /g, ''))
  if (!r.total || !h.total) return 0
  const p = r.hit / r.total
  const rec = h.hit / h.total
  if (!p || !rec) return 0
  return ((1 + beta ** 2) * (p * rec)) / (beta ** 2 * p + rec)
}
