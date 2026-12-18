/**
 * Benchmark trybu lokalnego transmisji mszy (issue #583, część A).
 *
 * Potok: Nemotron 3.5 ASR streaming (CrispASR) → Hy-MT2 (llama.cpp, llama-server)
 * → Chatterbox Multilingual (codec.cpp, tts-server). Każdy etap to osobny proces HTTP
 * z modelem wczytanym raz — tak jak w docelowej aplikacji nadawcy.
 *
 * Uruchomienie (ścieżki poza repo, modele i nagrania NIE są commitowane):
 *   BENCH_BIN=C:/models/bin BENCH_MODELS=C:/models/models BENCH_AUDIO=C:/models/audio \
 *   BENCH_OUT=C:/models/results node tests/eval/live-mass/local.mjs gpu|cpu
 *
 * Wejście: BENCH_AUDIO/*.16k.wav (16 kHz mono PCM16) z nazwą `<opis>_<język>[...].16k.wav`.
 * Wyjście: BENCH_OUT/local-<profil>.json (metryki) i BENCH_OUT/local-<profil>-samples.json.
 */
import { execFile, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import {
  GLOSSARY,
  buildTranslationPrompt,
  chatterboxText,
  glossaryAccuracy,
  percentileStats,
  readWavPcm16,
  realTimeFactor,
  splitUtterances,
  wordErrorRate,
  writeWavPcm16,
} from './lib.mjs'
import { chrfPlusPlus } from './chrf.mjs'
import { charErrorRate, termErrorRate } from './wer.mjs'
import { hasPreamble, isPolish, numbersPreserved, sentenceRatio } from './quality.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const profile = process.argv[2] === 'cpu' || process.env.BENCH_PROFILE === 'cpu' ? 'cpu' : 'gpu'
const env = (name) => {
  const value = process.env[name]
  if (!value) throw new Error(`Brak zmiennej ${name} (patrz nagłówek pliku)`)
  return value
}
const BIN = env('BENCH_BIN')
const MODELS = env('BENCH_MODELS')
const AUDIO = env('BENCH_AUDIO')
const OUT = env('BENCH_OUT')
const MAX_UTTERANCES = Number(process.env.BENCH_MAX_UTTERANCES ?? 12)
const SILENCE_MS = 500
const REFERENCES = existsSync(path.join(here, 'data', 'references.json'))
  ? JSON.parse(readFileSync(path.join(here, 'data', 'references.json'), 'utf8'))
  : { entries: [] }
// Porty izolowane od dev-stacku (AGENTS.md § 11).
const PORTS = { asr: 18181, mt: 18182, tts: 18183 }

const exe = {
  asr: path.join(
    BIN,
    profile === 'gpu' ? 'crispasr-vulkan' : 'crispasr-cpu',
    `crispasr-windows-x86_64-${profile === 'gpu' ? 'vulkan' : 'cpu'}`,
    'crispasr.exe',
  ),
  mt: path.join(BIN, 'llama-vulkan', 'llama-server.exe'),
  tts: path.join(BIN, 'codec-vulkan', 'codec-v0.1.0-bin-windows-x64-vulkan', 'bin', 'tts-server.exe'),
}
const models = {
  asr: path.join(MODELS, 'nemotron-q8_0.gguf'),
  mt: path.join(MODELS, process.env.BENCH_MT_MODEL ?? 'hymt2-1.8b-q8_0.gguf'),
  ttsBackbone: path.join(MODELS, 'chatterbox-mtl-q8_0.gguf'),
  ttsCodec: path.join(MODELS, 'codec-q8_0.gguf'),
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function vramUsedMiB() {
  try {
    return Number(
      execFileSync('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'])
        .toString()
        .split('\n')[0],
    )
  } catch {
    return null
  }
}

function workingSetMiB(pid) {
  try {
    const line = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']).toString()
    const kb = Number(line.split('","')[4]?.replace(/[^0-9]/g, ''))
    return Number.isFinite(kb) ? Math.round(kb / 1024) : null
  } catch {
    return null
  }
}

async function startServer(name, args, healthUrl, extraEnv = {}) {
  const vramBefore = vramUsedMiB()
  const t0 = performance.now()
  const child = spawn(exe[name], args, {
    env: { ...process.env, ...extraEnv },
    stdio: 'ignore',
    windowsHide: true,
  })
  for (;;) {
    if (child.exitCode !== null) throw new Error(`${name}: proces zakończył się kodem ${child.exitCode}`)
    try {
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(2000) })
      if (res.ok) break
    } catch {
      // serwer jeszcze nie słucha
    }
    if (performance.now() - t0 > 600_000) throw new Error(`${name}: brak gotowości po 10 min`)
    await sleep(250)
  }
  const loadMs = performance.now() - t0
  const vramAfter = vramUsedMiB()
  return {
    child,
    stats: {
      loadMs,
      vramMiB: vramBefore === null ? null : vramAfter - vramBefore,
      peakRamMiB: workingSetMiB(child.pid),
    },
  }
}

async function asr(wavBuffer, language) {
  const form = new FormData()
  form.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'chunk.wav')
  form.append('response_format', 'verbose_json')
  form.append('language', language)
  const t0 = performance.now()
  const res = await fetch(`http://127.0.0.1:${PORTS.asr}/inference`, { method: 'POST', body: form })
  const body = await res.json()
  const text =
    (body.segments ?? [])
      .map((s) => s.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim() || (body.text ?? '').trim()
  return { text, ms: performance.now() - t0 }
}

async function translate(text, source) {
  const t0 = performance.now()
  const res = await fetch(`http://127.0.0.1:${PORTS.mt}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [{ role: 'user', content: buildTranslationPrompt(text, source) }],
      max_tokens: 400,
    }),
  })
  const body = await res.json()
  return {
    text: body.choices?.[0]?.message?.content?.trim() ?? '',
    ms: performance.now() - t0,
    usage: body.usage,
  }
}

async function tts(text, lang = 'pl') {
  const t0 = performance.now()
  const res = await fetch(`http://127.0.0.1:${PORTS.tts}/v1/audio/speech`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'tts', input: chatterboxText(text, lang), response_format: 'wav' }),
  })
  const buffer = Buffer.from(await res.arrayBuffer())
  const ms = performance.now() - t0
  const { sampleRate, samples } = readWavPcm16(buffer)
  return { buffer, ms, audioSec: samples.length / sampleRate }
}

/** Szczytowy RAM procesów: asynchronicznie co 5 s (synchroniczny `tasklist` blokowałby pomiar czasu). */
function trackPeakRam(children) {
  const peaks = Object.fromEntries(Object.keys(children).map((k) => [k, 0]))
  const timer = setInterval(() => {
    for (const [name, child] of Object.entries(children)) {
      execFile('tasklist', ['/FI', `PID eq ${child.pid}`, '/FO', 'CSV', '/NH'], (error, stdout) => {
        const kb = error
          ? NaN
          : Number(
              String(stdout)
                .split('","')[4]
                ?.replace(/[^0-9]/g, ''),
            )
        if (Number.isFinite(kb)) peaks[name] = Math.max(peaks[name], Math.round(kb / 1024))
      })
    }
  }, 5000)
  return { peaks, stop: () => clearInterval(timer) }
}

async function main() {
  mkdirSync(OUT, { recursive: true })
  const result = {
    profile,
    date: new Date().toISOString(),
    hardware: {
      cpu: os.cpus()[0]?.model ?? 'nieznany',
      threads: os.cpus().length,
      ramGiB: Math.round(os.totalmem() / 2 ** 30),
      platform: `${os.platform()} ${os.release()}`,
    },
    models,
    servers: {},
    files: [],
    warmupMs: {},
  }
  const gpuArgs = profile === 'gpu'
  const asrServer = await startServer(
    'asr',
    ['--server', '--port', String(PORTS.asr), '-m', models.asr, ...(gpuArgs ? [] : ['-ng', '-t', '8'])],
    `http://127.0.0.1:${PORTS.asr}/health`,
    // Preset 3 = paczki 1120 ms (att_context [56,13]); domyślne 80 ms są > 1× czasu rzeczywistego.
    { CRISPASR_NEMOTRON_CONTEXT_PRESET: '3' },
  )
  const mtServer = await startServer(
    'mt',
    [
      '-m',
      models.mt,
      '--port',
      String(PORTS.mt),
      '-c',
      '4096',
      '-ngl',
      gpuArgs ? '99' : '0',
      '--temp',
      '0.7',
      '--top-p',
      '0.6',
      '--top-k',
      '20',
      '--repeat-penalty',
      '1.05',
    ],
    `http://127.0.0.1:${PORTS.mt}/health`,
  )
  const startTts = () =>
    startServer(
      'tts',
      [
        ...(gpuArgs ? ['--gpu'] : ['--n-threads', '8']),
        '--backbone',
        models.ttsBackbone,
        '--model',
        models.ttsCodec,
        '--port',
        String(PORTS.tts),
      ],
      `http://127.0.0.1:${PORTS.tts}/v1/audio/voices`,
    )
  const ttsServer = await startTts()
  const children = { asr: asrServer.child, mt: mtServer.child, tts: ttsServer.child }
  result.ttsRestarts = 0
  /** TTS zdania po zdaniu (jak w strumieniu): czas do pierwszego audio i łączny; awaria serwera = restart. */
  const speak = async (text) => {
    const sentences = text
      .match(/[^.!?…]+[.!?…]*/g)
      ?.map((x) => x.trim())
      .filter(Boolean) ?? [text]
    const t0 = performance.now()
    let firstMs = null
    let audioSec = 0
    const buffers = []
    for (const sentence of sentences) {
      try {
        const out = await tts(sentence)
        audioSec += out.audioSec
        buffers.push(out.buffer)
      } catch (error) {
        console.log(`TTS: błąd (${error.cause?.code ?? error.message}) — restart serwera`)
        children.tts.kill()
        result.ttsRestarts += 1
        children.tts = (await startTts()).child
        continue
      }
      firstMs ??= performance.now() - t0
    }
    return { firstMs, ms: performance.now() - t0, audioSec, buffer: buffers[0] }
  }
  result.servers = { asr: asrServer.stats, mt: mtServer.stats, tts: ttsServer.stats }
  const ram = trackPeakRam(children)
  try {
    // Rozgrzewka: pierwsze wywołanie Vulkan kompiluje shadery (raz na maszynę, potem cache sterownika).
    const warm = Int16Array.from({ length: 16000 * 3 }, (_, i) => Math.round(3000 * Math.sin(i / 7)))
    let t0 = performance.now()
    await asr(writeWavPcm16(warm, 16000), 'fr')
    result.warmupMs.asr = performance.now() - t0
    t0 = performance.now()
    await translate('Le Seigneur soit avec vous.', 'fr')
    result.warmupMs.mt = performance.now() - t0
    t0 = performance.now()
    await speak('Pan z wami.')
    result.warmupMs.tts = performance.now() - t0

    // Syntetyczne czytanie (Iz 11, referencja z tests/eval/live-mass) — jedyny materiał z dokładnym WER.
    const refFr = readFileSync(path.join(here, 'data', 'fr_reading.txt'), 'utf8').trim()
    const refPl = readFileSync(path.join(here, 'data', 'pl_reading.txt'), 'utf8').trim()
    const syntheticPath = path.join(AUDIO, 'synthetic-reading_fr.16k.wav')
    if (!existsSync(syntheticPath)) {
      const raw = path.join(AUDIO, 'synthetic-reading_fr.24k.wav')
      writeFileSync(raw, (await tts(refFr, 'fr')).buffer)
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-ac', '1', '-ar', '16000', syntheticPath])
    }

    const samples = []
    const files = readdirSync(AUDIO)
      .filter((f) => f.endsWith('.16k.wav'))
      .sort()
    for (const file of files) {
      const lang = file.match(/_(fr|it|es|pt|de|en)[._]/)?.[1] ?? 'fr'
      const buffer = readFileSync(path.join(AUDIO, file))
      const { sampleRate, samples: pcm } = readWavPcm16(buffer)
      const durationSec = pcm.length / sampleRate
      const full = await asr(buffer, lang)
      const entry = {
        file,
        lang,
        durationSec,
        asrFullMs: full.ms,
        asrRtf: full.ms / 1000 / durationSec,
        transcript: full.text,
      }
      const referencePath = path.join(OUT, `reference-${file}.txt`)
      const referenceFile = REFERENCES.entries.find((e) => e.audioFile === file)?.reference ?? null
      const manualPath = referenceFile ? path.join(here, 'data', referenceFile) : null
      const manual =
        manualPath && existsSync(manualPath)
          ? { path: `data/${referenceFile}`, text: readFileSync(manualPath, 'utf8').trim() }
          : null
      if (manual) {
        const glossaryTerms = Object.keys(GLOSSARY[lang] ?? {})
        entry.reference = manual.path
        entry.werVsReference = wordErrorRate(manual.text, full.text)
        entry.cerVsReference = charErrorRate(manual.text, full.text)
        entry.termWer = termErrorRate(manual.text, full.text, glossaryTerms)
      } else if (existsSync(referencePath))
        entry.werVsWhisperLargeTurbo = wordErrorRate(readFileSync(referencePath, 'utf8'), full.text)

      const utterances = splitUtterances(pcm, sampleRate, { silenceMs: SILENCE_MS }).slice(0, MAX_UTTERANCES)
      const rows = []
      const translations = []
      const pairs = []
      for (const [index, u] of utterances.entries()) {
        const chunk = writeWavPcm16(pcm.subarray(u.start, u.end), sampleRate)
        const a = await asr(chunk, lang)
        if (!a.text) continue
        const m = await translate(a.text, lang)
        const s = m.text ? await speak(m.text) : { firstMs: 0, ms: 0, audioSec: 0 }
        translations.push(m.text)
        pairs.push({ source: a.text, translation: m.text })
        // Opóźnienie od końca wypowiedzi do początku audio tłumaczenia (bez dystrybucji do słuchacza).
        const e2eMs = SILENCE_MS + a.ms + m.ms + (s.firstMs ?? s.ms)
        const row = {
          index,
          utteranceSec: (u.end - u.start) / sampleRate,
          asrMs: a.ms,
          mtMs: m.ms,
          ttsFirstMs: s.firstMs,
          ttsMs: s.ms,
          ttsAudioSec: s.audioSec,
          e2eMs,
        }
        console.log(
          file,
          JSON.stringify(row, (k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)),
        )
        rows.push(row)
        samples.push({ file, index, source: a.text, translation: m.text })
        writeFileSync(path.join(OUT, `local-${profile}-${file}-${index}.wav`), s.buffer ?? Buffer.alloc(0))
      }
      const pick = (key) => rows.map((r) => r[key])
      const latencyKeys = ['asrMs', 'mtMs', 'ttsFirstMs', 'ttsMs', 'e2eMs']
      const statsOf = (key) => Object.fromEntries(latencyKeys.map((k) => [k, percentileStats(pick(k))[key]]))
      entry.utterances = rows.length
      entry.p50 = statsOf('p50')
      entry.p95 = statsOf('p95')
      entry.max = statsOf('max')
      const ttsAudio = rows.reduce((sum, r) => sum + r.ttsAudioSec, 0)
      const speechSec = rows.reduce((sum, r) => sum + r.utteranceSec, 0)
      entry.ttsRtf = realTimeFactor(
        rows.reduce((sum, r) => sum + r.ttsMs, 0),
        ttsAudio,
      )
      entry.mtRtf = realTimeFactor(
        rows.reduce((sum, r) => sum + r.mtMs, 0),
        speechSec,
      )
      const glossaryScores = pairs
        .map((p) => glossaryAccuracy(p.source, p.translation, lang))
        .filter((score) => score !== null)
      entry.glossaryAccuracy = glossaryScores.length
        ? glossaryScores.reduce((sum, score) => sum + score, 0) / glossaryScores.length
        : null
      entry.translationChecks = pairs.length
        ? {
            preambleRate: pairs.filter((p) => hasPreamble(p.translation)).length / pairs.length,
            numbersLostRate:
              pairs.filter((p) => !numbersPreserved(p.source, p.translation)).length / pairs.length,
            nonPolishRate: pairs.filter((p) => !isPolish(p.translation)).length / pairs.length,
            sentenceRatio:
              pairs.reduce((sum, p) => sum + sentenceRatio(p.source, p.translation), 0) / pairs.length,
          }
        : null
      if (file.startsWith('synthetic-reading'))
        entry.chrfVsReference = chrfPlusPlus(translations.join(' '), refPl)
      entry.rows = rows
      result.files.push(entry)
      console.log(
        `${file}: RTF ASR ${entry.asrRtf.toFixed(2)}, e2e p50 ${Math.round(entry.p50.e2eMs ?? 0)} ms, p95 ${Math.round(entry.p95.e2eMs ?? 0)} ms`,
      )
    }
    result.peakRamMiB = ram.peaks
    result.vramTotalMiB = vramUsedMiB()
    writeFileSync(path.join(OUT, `local-${profile}.json`), JSON.stringify(result, null, 2))
    writeFileSync(path.join(OUT, `local-${profile}-samples.json`), JSON.stringify(samples, null, 2))
  } finally {
    ram.stop()
    for (const child of Object.values(children)) child.kill()
  }
}

await main()
