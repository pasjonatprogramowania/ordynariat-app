/**
 * Wspólne funkcje benchmarku transmisji tłumaczenia mszy (issue #583, część A).
 * Czysty JS bez zależności: WER, percentyle, WAV PCM16, podział na wypowiedzi, prompt MT.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

/** Glosariusz liturgiczny (źródło → polski), wspólny dla trybu lokalnego i online. */
export const GLOSSARY = JSON.parse(readFileSync(path.join(here, 'glossary.json'), 'utf8'))

/** Normalizacja do WER: małe litery, bez interpunkcji, apostrof jako granica słowa. */
export function normalizeWords(text) {
  return (
    text
      .toLowerCase()
      .normalize('NFC')
      .replace(/[’'`]/g, ' ')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  )
}

/** Word Error Rate = (S + D + I) / N, liczone odległością Levenshteina na słowach. */
export function wordErrorRate(reference, hypothesis) {
  const ref = normalizeWords(reference)
  const hyp = normalizeWords(hypothesis)
  if (ref.length === 0) return hyp.length === 0 ? 0 : 1
  let prev = Array.from({ length: hyp.length + 1 }, (_, j) => j)
  for (let i = 1; i <= ref.length; i += 1) {
    const cur = [i]
    for (let j = 1; j <= hyp.length; j += 1) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost)
    }
    prev = cur
  }
  return prev[hyp.length] / ref.length
}

/** Percentyl metodą najbliższej rangi (p w zakresie 0–100). */
export function percentile(values, p) {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const rank = Math.ceil((p / 100) * sorted.length)
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]
}

/** Opóźnienie p50/p95/max (null dla pustej listy). */
export function percentileStats(values) {
  if (values.length === 0) return { p50: null, p95: null, max: null }
  return {
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    max: Math.max(...values),
  }
}

/** Real-Time Factor: czas przetwarzania (ms) / czas dźwięku (s). */
export function realTimeFactor(processingMs, audioSec) {
  if (!(audioSec > 0)) return null
  return processingMs / 1000 / audioSec
}

function escapeRe(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function hasTermBoundary(text, term) {
  const lower = text.toLowerCase().normalize('NFC')
  const t = term.toLowerCase().normalize('NFC')
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(t)}(?![\\p{L}\\p{N}])`, 'u').test(lower)
}

function stemPrefixLen(word) {
  const len = [...word].length
  return len > 6 ? Math.max(5, len - 3) : Math.max(4, len - 3)
}

function wordStemMatch(a, b) {
  if (a === b) return true
  const n = Math.max(stemPrefixLen(a), stemPrefixLen(b))
  const aa = [...a]
  const bb = [...b]
  if (aa.length < n || bb.length < n) return false
  for (let i = 0; i < n; i += 1) {
    if (aa[i] !== bb[i]) return false
  }
  return true
}

function hasTargetStem(translation, target) {
  const trWords =
    translation
      .toLowerCase()
      .normalize('NFC')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  const tWords =
    target
      .toLowerCase()
      .normalize('NFC')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  if (tWords.length === 0) return false
  // Słowa celu muszą stać obok siebie (bez przerwy; sąsiednia sekwencja).
  for (let start = 0; start < trWords.length; start += 1) {
    if (!wordStemMatch(trWords[start], tWords[0])) continue
    let prev = start
    let ok = true
    for (let ti = 1; ti < tWords.length; ti += 1) {
      const next = prev + 1
      if (next >= trWords.length || !wordStemMatch(trWords[next], tWords[ti])) {
        ok = false
        break
      }
      prev = next
    }
    if (ok) return true
  }
  return false
}

/**
 * Trafność glosariusza: odsetek haseł obecnych w tekście źródłowym, których polskie
 * tłumaczenie z glosariusza występuje w tłumaczeniu (bez wielkości liter).
 * Źródło: dopasowanie na granicach słów (Unicode). Tłumaczenie: słowa celu obok siebie
 * (sąsiednia sekwencja), porównane po prefiksie rdzenia (max(5, len-3) dla słów
 * dłuższych niż 6 znaków, inaczej max(4, len-3)), żeby złapać polską odmianę.
 * Zwraca `null`, gdy źródło nie zawiera żadnego hasła.
 */
export function glossaryAccuracy(source, translation, lang, glossary = GLOSSARY) {
  const entries = Object.entries(glossary[lang] ?? {}).filter(([term]) => hasTermBoundary(source, term))
  if (entries.length === 0) return null
  const matched = entries.filter(([, target]) => hasTargetStem(translation, target))
  return matched.length / entries.length
}

/** Odczyt WAV PCM16 mono (nagłówek RIFF z dowolnymi chunkami przed `data`). */
export function readWavPcm16(buffer) {
  let offset = 12
  let sampleRate = 0
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    if (id === 'fmt ') sampleRate = buffer.readUInt32LE(offset + 12)
    if (id === 'data') {
      const data = buffer.subarray(offset + 8, offset + 8 + size)
      return {
        sampleRate,
        samples: new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length)),
      }
    }
    offset += 8 + size + (size % 2)
  }
  throw new Error('WAV bez chunku data')
}

/** Zapis WAV PCM16 mono. */
export function writeWavPcm16(samples, sampleRate) {
  const header = Buffer.alloc(44)
  const dataBytes = samples.length * 2
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + dataBytes, 4)
  header.write('WAVEfmt ', 8, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(dataBytes, 40)
  return Buffer.concat([header, Buffer.from(samples.buffer, samples.byteOffset, dataBytes)])
}

/**
 * Podział na wypowiedzi energetycznym VAD (ramki 30 ms, próg względem mediany energii):
 * wypowiedź kończy cisza >= `silenceMs` albo długość `maxMs` (jak w ADR-0070 pkt 4).
 * Zwraca przedziały w próbkach: [{ start, end }].
 */
export function splitUtterances(samples, sampleRate, { silenceMs = 500, maxMs = 12000, minMs = 1000 } = {}) {
  const frame = Math.round(sampleRate * 0.03)
  const energies = []
  for (let i = 0; i + frame <= samples.length; i += frame) {
    let sum = 0
    for (let j = i; j < i + frame; j += 1) sum += samples[j] * samples[j]
    energies.push(Math.sqrt(sum / frame))
  }
  const median = percentile(energies, 50) ?? 0
  const threshold = Math.max(200, median * 0.6)
  const silenceFrames = Math.round(silenceMs / 30)
  const maxFrames = Math.round(maxMs / 30)
  const minFrames = Math.round(minMs / 30)
  const out = []
  let start = -1
  let quiet = 0
  energies.forEach((energy, index) => {
    const speech = energy >= threshold
    if (start < 0) {
      if (speech) {
        start = index
        quiet = 0
      }
      return
    }
    quiet = speech ? 0 : quiet + 1
    const length = index - start + 1
    if (quiet >= silenceFrames || length >= maxFrames) {
      if (length >= minFrames) out.push({ start: start * frame, end: (index + 1) * frame })
      start = -1
      quiet = 0
    }
  })
  if (start >= 0 && energies.length - start >= minFrames)
    out.push({ start: start * frame, end: energies.length * frame })
  return out
}

const LANGUAGE_NAMES = {
  fr: 'French',
  it: 'Italian',
  es: 'Spanish',
  pt: 'Portuguese',
  de: 'German',
  en: 'English',
  pl: 'Polish',
}

/**
 * Prompt „Terminology” z karty modelu Hy-MT2 (ten sam dla LLM ogólnych): glosariusz
 * ograniczony do haseł występujących w tekście, żeby nie wydłużać promptu.
 */
export function buildTranslationPrompt(text, source, target = 'pl') {
  const lower = text.toLowerCase()
  const entries = Object.entries(GLOSSARY[source] ?? {}).filter(([term]) =>
    lower.includes(term.toLowerCase()),
  )
  const terms = entries.map(([from, to]) => `${from} translates to ${to}`).join('\n')
  const head = terms ? `Reference the following translations:\n${terms}\n\n` : ''
  return `${head}Translate the following text into ${LANGUAGE_NAMES[target]}. Note that you must ONLY output the translated result without any additional explanation:\n\n${text}`
}

/** Tekst dla Chatterbox Multilingual: małe litery + NFKD + znacznik języka (karta modelu). */
export function chatterboxText(text, lang = 'pl') {
  return `[${lang}]${text.toLowerCase().normalize('NFKD')}`
}
