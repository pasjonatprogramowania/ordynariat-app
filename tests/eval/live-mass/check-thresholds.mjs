/**
 * Sprawdzanie progów regresji benchmarku (issue #596, część A/D).
 *
 * Czyta wyniki JSON z katalogu `BENCH_OUT` (`local-gpu.json`, `local-cpu.json`, `online.json`)
 * i porównuje metryki z progami z `thresholds.json`. Kod wyjścia 1 = przekroczony próg.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

/** `max`/`min` po liczbach; `null`, gdy brak danych. */
function agg(values, mode) {
  const nums = values.filter(Number.isFinite)
  if (nums.length === 0) return null
  return mode === 'min' ? Math.min(...nums) : Math.max(...nums)
}

/** Najgorsze metryki z pliku wyników (WER/CER/chrF/glosariusz to maks./min. po plikach). */
export function aggregateResult(result) {
  const files = result.files ?? []
  return {
    wer: agg(
      files.map((f) => f.werVsReference),
      'max',
    ),
    cer: agg(
      files.map((f) => f.cerVsReference),
      'max',
    ),
    chrf: agg(
      files.map((f) => f.chrfVsReference),
      'min',
    ),
    glossaryAccuracy: agg(
      files.map((f) => f.glossaryAccuracy),
      'min',
    ),
    asrRtf: agg(
      files.map((f) => f.asrRtf),
      'max',
    ),
    mtRtf: agg(
      files.map((f) => f.mtRtf),
      'max',
    ),
    ttsRtf: agg(
      files.map((f) => f.ttsRtf),
      'max',
    ),
    e2eP95Ms: agg(
      files.map((f) => f.p95?.e2eMs),
      'max',
    ),
  }
}

const RULES = [
  ['maxWer', 'wer', 'max'],
  ['maxCer', 'cer', 'max'],
  ['minChrf', 'chrf', 'min'],
  ['minGlossaryAccuracy', 'glossaryAccuracy', 'min'],
  ['maxAsrRtf', 'asrRtf', 'max'],
  ['maxMtRtf', 'mtRtf', 'max'],
  ['maxTtsRtf', 'ttsRtf', 'max'],
  ['maxE2eP95Ms', 'e2eP95Ms', 'max'],
]

const REQUIRED = ['wer', 'e2eP95Ms']

/** Porównuje zagregowane metryki z limitami; zwraca `{ passed, failures }`. */
export function checkThresholds(result, limits) {
  const metrics = aggregateResult(result)
  const failures = []
  for (const [limitKey, metric, mode] of RULES) {
    const limit = limits?.[limitKey]
    const actual = metrics[metric]
    if (!Number.isFinite(limit) || actual === null) continue
    const failed = mode === 'max' ? actual > limit : actual < limit
    if (failed) failures.push({ metric, actual, limit, limitKey })
  }
  const missing = REQUIRED.filter((metric) => metrics[metric] === null)
  return { passed: failures.length === 0 && missing.length === 0, failures, metrics, missing }
}

export function loadThresholds(file = path.join(here, 'thresholds.json')) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

/** Sprawdza wszystkie znalezione pliki wyników w katalogu; zwraca listę wyników per profil. */
export function checkOutDir(outDir, thresholds = loadThresholds()) {
  if (!existsSync(outDir)) return []
  const results = []
  for (const name of readdirSync(outDir).sort()) {
    const key = name.replace(/\.json$/, '')
    if (!thresholds[key] || !name.endsWith('.json')) continue
    if (name.includes('-samples')) continue
    const result = JSON.parse(readFileSync(path.join(outDir, name), 'utf8'))
    results.push({ profile: key, ...checkThresholds(result, thresholds[key]) })
  }
  return results
}

function main() {
  const outDir = process.env.BENCH_OUT ?? process.argv[2]
  if (!outDir) {
    console.error('Ustaw BENCH_OUT lub podaj katalog z wynikami jako argument')
    process.exit(1)
  }
  const results = checkOutDir(outDir)
  if (results.length === 0) {
    console.error(`Brak plików wyników (${Object.keys(loadThresholds()).join(', ')}) w ${outDir}`)
    process.exit(1)
  }
  let failed = false
  for (const result of results) {
    for (const failure of result.failures) {
      failed = true
      console.error(
        `PRÓG ${result.profile}: ${failure.metric} = ${failure.actual} (${failure.limitKey} = ${failure.limit})`,
      )
    }
    if (result.missing?.length) {
      failed = true
      console.error(`BRAK DANYCH ${result.profile}: ${result.missing.join(', ')}`)
    }
    if (result.passed) console.log(`OK ${result.profile}`)
  }
  process.exit(failed ? 1 : 0)
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) main()
