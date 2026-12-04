/**
 * Ewaluacja na książce (ADR-0061), dane w `data/` (Verne, „W 80 dni dookoła świata”, rozdz. I–IV).
 *
 * 1. OCR: każdy PDF (druk i pismo odręczne, en/fr/pl) wobec oczyszczonego wzorca w tym samym języku:
 *    WER (błędy słów), chrF++ i ocena `assessOcrQuality` — sprawdza, czy próg „niewyraźny OCR” trafia.
 * 2. Tłumaczenie rozdziału I en/fr → pl, warianty A (sam m2m100) i B (A + weryfikator), wobec
 *    polskiego przekładu z Wolnych Lektur. Przekład wzorcowy jest swobodny (XIX w.), więc liczy się
 *    różnica A–B i tekst czysty–OCR, nie wartość bezwzględna chrF++.
 *
 * Wymaga `node ocr.mjs data/<plik>.pdf` dla każdego PDF (wyniki w `data/ocr-out`).
 * Użycie: node book-eval.mjs [--ocr-only] → tabele markdown na stdout, szczegóły w book-results.json.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { normalizeOcrText } from '../../../packages/shared/src/translator.ts'
import { assessOcrQuality } from '../../../packages/shared/src/ocrQuality.ts'
import { chrfPlusPlus } from './asserts/chrf.mjs'

const dataDir = new URL('./data/', import.meta.url)
const read = (name) => readFileSync(new URL(name, dataDir), 'utf8')

const DOCS = ['en', 'fr', 'pl'].flatMap((lang) => [
  { lang, hand: false, name: `${lang}_ch1_4_images` },
  { lang, hand: true, name: `${lang}_ch1_4_images_handwriting-v2` },
])

const HEADINGS = {
  en: /^[ \t]*CHAPTER [IVX]+\b.*$/gim,
  fr: /^[ \t]*(?:CHAPITRE[ \t]+)?[IVX]+\.?[ \t]*$/gim,
  pl: /^[ \t]*Rozdział [IVX]+\..*$/gim,
}

/** Rozdział I; gdy OCR zgubił nagłówki, przybliżenie proporcją długości z wzorca. */
function firstChapter(text, lang, fallbackRatio) {
  const starts = [...text.matchAll(HEADINGS[lang])].map((m) => m.index)
  if (starts.length >= 2) {
    const chapter = text.slice(starts[0], starts[1]).trim()
    const share = chapter.length / text.length
    if (!fallbackRatio || (share > fallbackRatio * 0.6 && share < fallbackRatio * 1.5)) return chapter
  }
  return text.slice(0, Math.round(text.length * (fallbackRatio ?? 0.25))).trim()
}

/** Słowa do WER: małe litery, jednolity apostrof, bez interpunkcji i dzielenia wyrazów na końcu linii. */
const words = (text) =>
  text
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/-\n(?=\p{Ll})/gu, '')
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)

/** Word Error Rate: odległość edycyjna na słowach / liczba słów wzorca. */
function wer(hypothesis, reference) {
  const h = words(hypothesis)
  const r = words(reference)
  let prev = Int32Array.from({ length: h.length + 1 }, (_, j) => j)
  for (let i = 1; i <= r.length; i += 1) {
    const cur = new Int32Array(h.length + 1)
    cur[0] = i
    for (let j = 1; j <= h.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[h.length] / Math.max(1, r.length)
}

const pct = (x) => `${(x * 100).toFixed(1)}%`
// chrF++ w skali 0–100, jak w sacrebleu.
const chrf = (hypothesis, reference) => chrfPlusPlus(hypothesis, reference) * 100
// Wzorzec PL z Wolnych Lektur ma nagłówek wydawcy i początek rozdziału V, których nie ma w PDF-ach.
const bookBody = (text, lang) =>
  lang === 'pl' ? text.slice(text.indexOf('Rozdział I.'), text.indexOf('Rozdział V.')).trim() : text
const refs = Object.fromEntries(
  ['en', 'fr', 'pl'].map((lang) => [lang, bookBody(read(`${lang}_ch1_4.txt`), lang)]),
)
const refChapter = Object.fromEntries(
  Object.entries(refs).map(([lang, text]) => [lang, firstChapter(text, lang, null)]),
)
const ratio = (lang) => refChapter[lang].length / refs[lang].length

const results = { ocr: [], translation: [] }

console.log('## OCR\n')
console.log('| dokument | WER | chrF++ | pewność OCR | słowa funkcyjne | śmieci | ocena |')
console.log('| --- | ---: | ---: | ---: | ---: | ---: | --- |')
for (const doc of DOCS) {
  const text = normalizeOcrText(read(`ocr-out/${doc.name}.txt`))
  const { confidences } = JSON.parse(read(`ocr-out/${doc.name}.json`))
  const quality = assessOcrQuality({ text, lang: doc.lang, confidences })
  const row = {
    ...doc,
    wer: wer(text, refs[doc.lang]),
    chrf: chrf(text, refs[doc.lang]),
    quality,
    text,
  }
  results.ocr.push(row)
  const conf = quality.meanConfidence === null ? '—' : quality.meanConfidence.toFixed(3)
  console.log(
    `| ${doc.name} | ${pct(row.wer)} | ${row.chrf.toFixed(1)} | ${conf} | ${pct(quality.functionWordRate)} | ${pct(quality.garbageRate)} | ${quality.level}${quality.reasons.length ? ` (${quality.reasons.join(', ')})` : ''} |`,
  )
}

if (!process.argv.includes('--ocr-only')) {
  const { translate, translateAndVerify } = await import('./models.mjs')
  const target = refChapter.pl
  const sources = [
    ...['en', 'fr'].map((lang) => ({
      label: `${lang} wzorzec (bez OCR)`,
      lang,
      text: refChapter[lang],
      level: '—',
    })),
    ...results.ocr
      .filter((row) => row.lang !== 'pl')
      .map((row) => ({
        label: `${row.lang} OCR ${row.hand ? 'pismo odręczne' : 'druk'}`,
        lang: row.lang,
        text: firstChapter(row.text, row.lang, ratio(row.lang)),
        level: row.quality.level,
      })),
  ]

  console.log('\n## Tłumaczenie rozdziału I → pl (chrF++ wobec przekładu z Wolnych Lektur)\n')
  console.log(
    '| źródło | ocena OCR | znaki | A chrF++ | B chrF++ | Δ B–A | oznaczone | zmienione | czas A | czas weryfikacji |',
  )
  console.log('| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const source of sources) {
    const text = normalizeOcrText(source.text)
    let started = Date.now()
    const pairs = await translate(text, source.lang, 'pl')
    const msA = Date.now() - started
    const outputA = pairs.map((p) => p.translation).join('\n\n')
    started = Date.now()
    const { text: outputB, segments } = await translateAndVerify(text, source.lang, 'pl')
    const msB = Date.now() - started
    const flagged = segments.filter((s) => s.status === 'suspect').length
    const changed = segments.filter((s) => s.status === 'suspect' && s.suggestion).length
    const row = {
      ...source,
      chars: text.length,
      chunks: pairs.length,
      chrfA: chrf(outputA, target),
      chrfB: chrf(outputB, target),
      flagged,
      changed,
      unchecked: segments.filter((s) => s.status === 'unchecked').length,
      msA,
      msB,
      outputA,
      outputB,
      segments,
    }
    results.translation.push(row)
    console.log(
      `| ${row.label} | ${row.level} | ${row.chars} | ${row.chrfA.toFixed(1)} | ${row.chrfB.toFixed(1)} | ${(row.chrfB - row.chrfA).toFixed(1)} | ${flagged}/${row.chunks} | ${changed} | ${(msA / 1000).toFixed(0)} s | ${(msB / 1000).toFixed(0)} s |`,
    )
  }
}

for (const row of results.ocr) delete row.text
writeFileSync(new URL('./book-results.json', import.meta.url), JSON.stringify(results, null, 2))
