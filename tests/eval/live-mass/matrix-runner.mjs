/**
 * Runner macierzy benchmarku transmisji mszy (ADR-0108, issue #598).
 *
 * Eliminacja etapami → pełna siatka finalistów. Bez modeli w testach:
 * `runCombo` jest wstrzykiwane. Wyniki JSON zapisywane poza repo (BENCH_OUT),
 * wznowienie pomija kombinacje z gotowym plikiem (unieważnianym, gdy plik jest
 * uszkodzony lub nie zgadza się z kluczem kombinacji/profilu).
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { baselineForProfile, variantAllowed } from './matrix.mjs'
import { paretoFront, pickWinner } from './pareto.mjs'

const DEFAULT_WEIGHTS = { wer: 0.3, cer: 0.1, chrf: 0.15, glossary: 0.2, p95: 0.15, rtf: 0.1, cost: 0.0 }

/** Baza kombinacji: `baseline` dla profili lokalnych, `baselineOnline` dla online. */
export function baselineCombo(matrix, profile = null) {
  return baselineForProfile(matrix, profile)
}

export function comboKey(combo, profileName = '') {
  const parts = Object.keys(combo)
    .sort()
    .map((k) => `${k}=${combo[k]}`)
  if (profileName) parts.unshift(`profile=${profileName}`)
  return parts.join('__')
}

function comboFileName(combo, profileName) {
  // skrót sha1 klucza: krótka, stabilna nazwa bez znaków problematycznych
  return `${createHash('sha1').update(comboKey(combo, profileName)).digest('hex')}.json`
}

/**
 * Plan eliminacji: etapy w kolejności. Kombinacje etapu powstają dopiero
 * w trakcie przebiegu, na zwycięzcy poprzednich etapów (sekwencyjnie).
 */
export function buildEliminationPlan(matrix, profile = null) {
  return (matrix.stages ?? []).map((stage) => ({
    stageId: stage.id,
    keepTopN: matrix.elimination?.keepTopN ?? 1,
    variants: (stage.variants ?? []).filter((v) => !profile || variantAllowed(v, profile)).map((v) => v.id),
  }))
}

/** Kombinacje jednego etapu: warianty etapu na aktualnej bazie (zwycięzcy poprzednich etapów). */
export function stageCombos(step, base) {
  const seen = new Set()
  const combos = []
  for (const variant of step.variants) {
    const combo = { ...base, [step.stageId]: variant }
    const key = comboKey(combo)
    if (seen.has(key)) continue
    seen.add(key)
    combos.push(combo)
  }
  return combos
}

/**
 * Sprawdza twarde ograniczenia profilu.
 * Brak limitu w profilu (`null`) -> pomijane. Brak metryki (`null`/`undefined`)
 * albo `NaN`/`Infinity` przy skończonym limicie to naruszenie (brak dowodu = nie przechodzi).
 */
export function checkConstraints(metrics, profile) {
  const violations = []
  const show = (v) => (v === undefined ? 'brak' : v === null ? 'null' : String(v))
  const over = (name, actual, limit) => {
    if (!Number.isFinite(limit)) return
    if (!Number.isFinite(actual)) return void violations.push(`${name} ${show(actual)} > ${limit}`)
    if (actual > limit) violations.push(`${name} ${actual} > ${limit}`)
  }
  const overEq = (name, actual, limit) => {
    if (!Number.isFinite(limit)) return
    // RTF >= 1.0 oznacza brak zapasu czasu rzeczywistego
    if (!Number.isFinite(actual)) return void violations.push(`${name} ${show(actual)} >= ${limit}`)
    if (actual >= limit) violations.push(`${name} ${actual} >= ${limit}`)
  }
  over('p95', metrics.p95E2eMs, profile.maxE2eP95Ms)
  overEq('asrRtf', metrics.asrRtf, profile.maxAsrRtf)
  overEq('mtRtf', metrics.mtRtf, profile.maxMtRtf)
  overEq('ttsRtf', metrics.ttsRtf, profile.maxTtsRtf)
  over('vram', metrics.vramGiB, profile.maxVramGiB)
  over('cost', metrics.costPerHourUsd, profile.maxCostPerHourUsd)
  return { ok: violations.length === 0, violations }
}

function num(v, fallback) {
  return Number.isFinite(v) ? v : fallback
}

/**
 * Niższy = lepszy. Brak metryki jakości liczony jako najgorszy przypadek (1),
 * brak p95/rtf/cost jako wartość GORSZA niż limit profilu (kara), żeby brak pomiaru nie wygrywał.
 */
export function scoreCombo(metrics, weights = DEFAULT_WEIGHTS, limits = {}) {
  const w = { ...DEFAULT_WEIGHTS, ...weights }
  const wer = num(metrics.wer, 1)
  const cer = num(metrics.cer, 1)
  const chrfLoss = 1 - num(metrics.chrf, 0)
  const glossLoss = 1 - num(metrics.glossaryAccuracy, 0)
  const p95Ref = Number.isFinite(limits.maxE2eP95Ms) ? limits.maxE2eP95Ms : 15000
  const p95 = num(metrics.p95E2eMs, p95Ref * 2) / p95Ref
  const rtf = Math.max(num(metrics.asrRtf, 2), num(metrics.mtRtf, 2), num(metrics.ttsRtf, 2))
  const costRef = Number.isFinite(limits.maxCostPerHourUsd) ? limits.maxCostPerHourUsd : 0
  // brak kosztu = gorzej niż limit (jak p95): 2x limit, a przy limicie 0 stała kara
  const cost = num(metrics.costPerHourUsd, costRef > 0 ? costRef * 2 : 1)
  return (
    w.wer * wer +
    w.cer * cer +
    w.chrf * chrfLoss +
    w.glossary * glossLoss +
    w.p95 * p95 +
    w.rtf * rtf +
    w.cost * cost
  )
}

/** Zapis atomowy: plik tymczasowy + rename (przerwanie nie zostawia uciętego JSON). */
function writeResult(file, value) {
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n')
  renameSync(tmp, file)
}

/**
 * Wczytuje gotowy wynik tylko gdy pasuje do klucza kombinacji i profilu.
 * `constraints`/`score` są przeliczane z zapisanych metryk, bo wagi i limity
 * mogły się zmienić od czasu zapisu. Uszkodzony JSON = brak wyniku.
 */
function loadResult(file, { key, combo, profileName, profile, weights }) {
  let saved
  try {
    saved = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
  if (!saved || typeof saved !== 'object') return null
  if (saved.key !== key || saved.profile !== profileName) return null
  if (!saved.metrics || typeof saved.metrics !== 'object') return null
  if (comboKey(saved.combo ?? {}) !== comboKey(combo)) return null
  return {
    ...saved,
    constraints: checkConstraints(saved.metrics, profile),
    score: scoreCombo(saved.metrics, weights, profile),
  }
}

async function evaluateCombo(combo, { outDir, profileName, profile, matrix, runCombo, cache }) {
  const key = comboKey(combo, profileName)
  if (cache.has(key)) return cache.get(key)
  const file = path.join(outDir, comboFileName(combo, profileName))
  let record = existsSync(file)
    ? loadResult(file, { key, combo, profileName, profile, weights: profile.weights ?? matrix.weights })
    : null
  if (!record) {
    const metrics = await runCombo(combo, { profileName, profile, matrix })
    const constraints = checkConstraints(metrics, profile)
    // profil może nadpisać wagi (np. online-tani waży koszt)
    const score = scoreCombo(metrics, profile.weights ?? matrix.weights, profile)
    record = {
      key,
      profile: profileName,
      combo,
      metrics,
      constraints,
      score,
      finishedAt: new Date().toISOString(),
    }
    writeResult(file, record)
  }
  cache.set(key, record)
  return record
}

function rank(records) {
  return [...records].sort((a, b) => {
    // najpierw spełniające ograniczenia
    if (a.constraints.ok !== b.constraints.ok) return a.constraints.ok ? -1 : 1
    return a.score - b.score || comboKey(a.combo).localeCompare(comboKey(b.combo))
  })
}

function cartesian(entries) {
  if (entries.length === 0) return [{}]
  const [head, ...rest] = entries
  const tail = cartesian(rest)
  const out = []
  for (const value of head.values) {
    for (const t of tail) out.push({ [head.key]: value, ...t })
  }
  return out
}

/**
 * Uruchamia eliminację etapami, potem pełną siatkę finalistów.
 * @param {{matrix:object, outDir:string, profileName:string, runCombo:Function}} opts
 */
export async function runMatrix({ matrix, outDir, profileName, runCombo }) {
  const profile = matrix.profiles?.[profileName]
  if (!profile) throw new Error(`Nieznany profil: ${profileName}`)
  mkdirSync(outDir, { recursive: true })

  const cache = new Map()
  const plan = buildEliminationPlan(matrix, profile)
  const elimination = []
  const allResults = []
  const finalistsByStage = new Map()
  // baza etapu = zwycięzcy etapów już rozegranych (kolejność ma znaczenie)
  const base = baselineCombo(matrix, profile)

  for (const step of plan) {
    const records = []
    for (const combo of stageCombos(step, base)) {
      const record = await evaluateCombo(combo, { outDir, profileName, profile, matrix, runCombo, cache })
      records.push(record)
      if (!allResults.some((r) => comboKey(r.combo, profileName) === comboKey(combo, profileName)))
        allResults.push(record)
    }
    const ranked = rank(records)
    const passing = ranked.filter((r) => r.constraints.ok)
    const kept = passing.slice(0, step.keepTopN).map((r) => r.combo[step.stageId])
    const rejected = ranked
      .filter((r) => !kept.includes(r.combo[step.stageId]))
      .map((r) => r.combo[step.stageId])
    // jeśli nic nie przeszło ograniczeń, zostaw bazę (żeby siatka finalistów nie była pusta)
    const keptFinal = kept.length > 0 ? kept : [base[step.stageId]]
    finalistsByStage.set(step.stageId, keptFinal)
    // zwycięzca etapu jest bazą dla następnego etapu („najlepsze STT na zwycięskim przetwarzaniu”)
    base[step.stageId] = keptFinal[0]
    elimination.push({
      stageId: step.stageId,
      keepTopN: step.keepTopN,
      kept: keptFinal,
      rejected,
      ranked: ranked.map((r) => ({
        variant: r.combo[step.stageId],
        score: r.score,
        ok: r.constraints.ok,
        violations: r.constraints.violations,
      })),
    })
  }

  // Pełna siatka finalistów
  const entries = (matrix.stages ?? []).map((s) => ({
    key: s.id,
    values: finalistsByStage.get(s.id) ?? [base[s.id]],
  }))
  const finalistCombos = cartesian(entries)
  const finalistResults = []
  for (const combo of finalistCombos) {
    const record = await evaluateCombo(combo, { outDir, profileName, profile, matrix, runCombo, cache })
    finalistResults.push(record)
    // dopisz do allResults tylko jeśli to nowa kombinacja (eliminacja mogła ją już policzyć)
    if (!allResults.some((r) => comboKey(r.combo, profileName) === comboKey(combo, profileName)))
      allResults.push(record)
  }

  const rankedFinalists = rank(finalistResults)
  const front = paretoFront(finalistResults)
  const winner = pickWinner(finalistResults, { profile })
  const brief = (r) => ({ combo: r.combo, score: r.score, ok: r.constraints.ok, metrics: r.metrics })

  const report = {
    version: 1,
    profile: profileName,
    generatedAt: new Date().toISOString(),
    elimination,
    front: front.map(brief),
    finalists: rankedFinalists.map(brief),
    winner: winner ? brief(winner) : null,
    results: allResults,
  }
  writeResult(path.join(outDir, `matrix-${profileName}-report.json`), report)
  return report
}
