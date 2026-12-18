/**
 * Front Pareto i wybór zwycięzcy per profil (ADR-0108, issue #598).
 * Jakość ↑, p95 e2e ↓, koszt/h ↓.
 */
import { checkConstraints, scoreCombo } from './matrix-runner.mjs'

function num(v, fallback) {
  return Number.isFinite(v) ? v : fallback
}

/** Jakość 0..1 (wyżej = lepiej): 1 - (WER + CER + (1-chrF) + (1-glossary))/4. */
export function qualityScore(metrics) {
  const wer = num(metrics.wer, 1)
  const cer = num(metrics.cer, 1)
  const chrfLoss = 1 - num(metrics.chrf, 0)
  const glossLoss = 1 - num(metrics.glossaryAccuracy, 0)
  return 1 - (wer + cer + chrfLoss + glossLoss) / 4
}

function objectives(metrics) {
  return {
    quality: qualityScore(metrics),
    p95: num(metrics.p95E2eMs, Number.POSITIVE_INFINITY),
    cost: num(metrics.costPerHourUsd, Number.POSITIVE_INFINITY),
  }
}

/** Czy `a` dominuje `b` (lepszy lub równy na wszystkich, lepszy na co najmniej jednym). */
function dominates(a, b) {
  const noWorse = a.quality >= b.quality && a.p95 <= b.p95 && a.cost <= b.cost
  const strictlyBetter = a.quality > b.quality || a.p95 < b.p95 || a.cost < b.cost
  return noWorse && strictlyBetter
}

/** Zwraca kandydatów niezdominowanych (front Pareto). */
export function paretoFront(candidates) {
  const objs = candidates.map((c) => ({ c, o: objectives(c.metrics ?? {}) }))
  return objs
    .filter(({ o: a }, i) => !objs.some(({ o: b }, j) => i !== j && dominates(b, a)))
    .map(({ c }) => c)
}

/**
 * Wybiera zwycięzcę: najpierw kandydaci spełniający ograniczenia profilu, potem
 * front Pareto, potem minimalny wynik scoreCombo (profile może nadpisać wagi).
 */
export function pickWinner(candidates, { profile = {}, weights } = {}) {
  const pool = candidates.filter((c) => checkConstraints(c.metrics ?? {}, profile).ok)
  const viable = pool.length > 0 ? pool : candidates
  const front = paretoFront(viable)
  const w = weights ?? profile.weights ?? undefined
  const ranked = [...front].sort((a, b) => {
    return scoreCombo(a.metrics ?? {}, w, profile) - scoreCombo(b.metrics ?? {}, w, profile)
  })
  return ranked[0] ?? null
}
