/**
 * Raport A vs B z plików wyników promptfoo (`-o results-N.json`), po jednym na powtórzenie.
 * Użycie: node report.mjs results-1.json [results-2.json ...] > report.md
 * Liczy średnią i rozrzut (min–max) między powtórzeniami, regresję i poprawy B względem A.
 */
import { readFileSync } from 'node:fs'

const RUBRICS = ['sense', 'meaning', 'grammar']
const files = process.argv.slice(2)
if (!files.length) {
  console.error('Podaj co najmniej jeden plik wyników promptfoo.')
  process.exit(2)
}

const loadRows = (file) => {
  const body = JSON.parse(readFileSync(file, 'utf8'))
  return (body.results?.results ?? []).map((row) => {
    const metrics = {}
    for (const component of row.gradingResult?.componentResults ?? []) {
      const metric = component.assertion?.metric
      if (metric) metrics[metric] = { pass: Boolean(component.pass), score: Number(component.score ?? 0) }
    }
    return {
      provider: row.provider?.label ?? row.provider?.id ?? '?',
      test: row.testCase?.description ?? row.vars?.source ?? '?',
      kind: row.testCase?.metadata?.kind ?? '?',
      latencyMs: Number(row.latencyMs ?? 0),
      changed: Boolean(row.response?.metadata?.changed),
      flagged: Number(row.response?.metadata?.flagged ?? 0),
      metrics,
    }
  })
}

const pct = (value) => `${(value * 100).toFixed(1)}%`
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0)
const rubricOk = (row) => RUBRICS.every((name) => row.metrics[name]?.pass)

const runs = files.map(loadRows)
const providers = [...new Set(runs.flat().map((row) => row.provider))].sort()

/** Statystyki jednego powtórzenia dla jednego wariantu. */
const statsFor = (rows) => ({
  n: rows.length,
  chrf: mean(rows.map((r) => r.metrics.chrf?.score ?? 0)),
  chrfOcr: mean(rows.filter((r) => r.kind === 'ocr').map((r) => r.metrics.chrf?.score ?? 0)),
  numbers: mean(rows.map((r) => (r.metrics.numbers?.pass ? 1 : 0))),
  ...Object.fromEntries(
    RUBRICS.map((name) => [name, mean(rows.map((r) => (r.metrics[name]?.pass ? 1 : 0)))]),
  ),
  allRubrics: mean(rows.map((r) => (rubricOk(r) ? 1 : 0))),
  latencyMs: mean(rows.map((r) => r.latencyMs)),
  flaggedRate: mean(rows.map((r) => (r.flagged > 0 ? 1 : 0))),
  changedRate: mean(rows.map((r) => (r.changed ? 1 : 0))),
})

const columns = [
  ['chrF++', 'chrf', (v) => (v * 100).toFixed(1)],
  ['chrF++ OCR', 'chrfOcr', (v) => (v * 100).toFixed(1)],
  ['liczby', 'numbers', pct],
  ['sens', 'sense', pct],
  ['znaczenie', 'meaning', pct],
  ['gramatyka', 'grammar', pct],
  ['wszystkie 3 kryteria', 'allRubrics', pct],
  ['oznaczone', 'flaggedRate', pct],
  ['zmienione', 'changedRate', pct],
  ['czas/próbkę [ms]', 'latencyMs', (v) => v.toFixed(0)],
]

const lines = [`# Raport ewaluacji tłumacza (powtórzeń: ${runs.length})`, '']
lines.push(`| wariant | n | ${columns.map(([label]) => label).join(' | ')} |`)
lines.push(`| --- | --- | ${columns.map(() => '---').join(' | ')} |`)
for (const provider of providers) {
  const perRun = runs.map((rows) => statsFor(rows.filter((row) => row.provider === provider)))
  const cells = columns.map(([, key, format]) => {
    const values = perRun.map((stats) => stats[key])
    const spread = Math.max(...values) - Math.min(...values)
    return runs.length > 1 ? `${format(mean(values))} (±${format(spread / 2)})` : format(values[0])
  })
  lines.push(`| ${provider} | ${perRun[0]?.n ?? 0} | ${cells.join(' | ')} |`)
}

// Regresja i poprawy: para A/B dla tej samej próbki w tym samym powtórzeniu.
const [providerA, providerB] = providers
if (providerA && providerB) {
  lines.push('', `## ${providerB} względem ${providerA}`, '')
  runs.forEach((rows, index) => {
    const byTest = (provider) => new Map(rows.filter((r) => r.provider === provider).map((r) => [r.test, r]))
    const a = byTest(providerA)
    const b = byTest(providerB)
    let goodInA = 0
    let regressed = 0
    let badInA = 0
    let fixed = 0
    const regressedTests = []
    for (const [test, rowA] of a) {
      const rowB = b.get(test)
      if (!rowB) continue
      if (rubricOk(rowA)) {
        goodInA += 1
        if (!rubricOk(rowB)) {
          regressed += 1
          regressedTests.push(test)
        }
      } else {
        badInA += 1
        if (rubricOk(rowB)) fixed += 1
      }
    }
    lines.push(
      `- powtórzenie ${index + 1}: regresja ${regressed}/${goodInA} (${pct(goodInA ? regressed / goodInA : 0)}) ` +
        `dobrych w A; poprawione ${fixed}/${badInA} (${pct(badInA ? fixed / badInA : 0)}) złych w A` +
        (regressedTests.length ? `; regresje: ${regressedTests.join(', ')}` : ''),
    )
  })
}

console.log(lines.join('\n'))
