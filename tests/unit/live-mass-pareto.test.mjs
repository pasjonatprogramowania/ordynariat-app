/**
 * Testy frontu Pareto i wyboru zwycięzcy (issue #598).
 * Przykłady policzone ręcznie.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { paretoFront, pickWinner, qualityScore } from '../eval/live-mass/pareto.mjs'

const m = (over = {}) => ({
  wer: 0.1,
  cer: 0.1,
  chrf: 0.8,
  glossaryAccuracy: 0.8,
  p95E2eMs: 5000,
  asrRtf: 0.4,
  mtRtf: 0.2,
  ttsRtf: 0.3,
  costPerHourUsd: 0,
  ...over,
})

test('qualityScore: średnia z czterech metryk jakości', () => {
  // q = 1 - (WER + CER + (1-chrF) + (1-glossary))/4
  //   = 1 - (0.1 + 0.1 + 0.2 + 0.2)/4 = 1 - 0.15 = 0.85
  assert.ok(Math.abs(qualityScore(m()) - 0.85) < 1e-12)
  assert.equal(qualityScore(m({ wer: 0, cer: 0, chrf: 1, glossaryAccuracy: 1 })), 1)
})

test('paretoFront usuwa kandydatów zdominowanych (jakość↑, p95↓, koszt↓)', () => {
  const candidates = [
    {
      id: 'A',
      metrics: m({
        wer: 0.05,
        cer: 0.05,
        chrf: 0.9,
        glossaryAccuracy: 0.9,
        p95E2eMs: 5000,
        costPerHourUsd: 0,
      }),
    }, // q=0.925
    {
      id: 'B',
      metrics: m({ wer: 0.2, cer: 0.2, chrf: 0.8, glossaryAccuracy: 0.8, p95E2eMs: 3000, costPerHourUsd: 0 }),
    }, // q=0.8
    {
      id: 'C',
      metrics: m({ wer: 0.3, cer: 0.3, chrf: 0.6, glossaryAccuracy: 0.6, p95E2eMs: 8000, costPerHourUsd: 0 }),
    }, // q=0.65, zdominowany przez A i B
  ]
  const front = paretoFront(candidates)
  assert.deepEqual(front.map((c) => c.id).sort(), ['A', 'B'])
})

test('paretoFront zachowuje kompromis jakość vs koszt', () => {
  const candidates = [
    {
      id: 'D',
      metrics: m({ wer: 0.0, cer: 0.0, chrf: 1.0, glossaryAccuracy: 1.0, p95E2eMs: 4000, costPerHourUsd: 2 }),
    },
    {
      id: 'E',
      metrics: m({
        wer: 0.2,
        cer: 0.2,
        chrf: 0.8,
        glossaryAccuracy: 0.8,
        p95E2eMs: 4000,
        costPerHourUsd: 0.2,
      }),
    },
  ]
  const front = paretoFront(candidates)
  assert.deepEqual(front.map((c) => c.id).sort(), ['D', 'E'])
})

test('pickWinner wybiera wg profilu: tani online preferuje koszt, najlepszy jakość', () => {
  const candidates = [
    {
      id: 'cheap',
      metrics: m({
        wer: 0.2,
        cer: 0.2,
        chrf: 0.7,
        glossaryAccuracy: 0.7,
        p95E2eMs: 6000,
        costPerHourUsd: 0.1,
      }),
    },
    {
      id: 'quality',
      metrics: m({
        wer: 0.0,
        cer: 0.0,
        chrf: 1.0,
        glossaryAccuracy: 1.0,
        p95E2eMs: 5000,
        costPerHourUsd: 3.0,
      }),
    },
  ]
  const profiles = {
    'online-tani': {
      maxE2eP95Ms: 15000,
      maxCostPerHourUsd: 0.5,
      weights: { wer: 0.2, cer: 0.1, chrf: 0.1, glossary: 0.1, p95: 0.1, rtf: 0.0, cost: 0.4 },
    },
    'online-najlepszy': {
      maxE2eP95Ms: 15000,
      maxCostPerHourUsd: 5.0,
      weights: { wer: 0.35, cer: 0.1, chrf: 0.2, glossary: 0.25, p95: 0.1, rtf: 0.0, cost: 0.0 },
    },
  }
  assert.equal(pickWinner(candidates, { profile: profiles['online-tani'] }).id, 'cheap')
  assert.equal(pickWinner(candidates, { profile: profiles['online-najlepszy'] }).id, 'quality')
})

test('pickWinner pomija kandydatów łamiących twarde ograniczenia profilu', () => {
  const candidates = [
    { id: 'fast-bad', metrics: m({ p95E2eMs: 20000, costPerHourUsd: 0 }) },
    { id: 'ok', metrics: m({ p95E2eMs: 5000, costPerHourUsd: 0 }) },
  ]
  const profile = { maxE2eP95Ms: 15000, maxCostPerHourUsd: 1 }
  const winner = pickWinner(candidates, { profile })
  assert.equal(winner.id, 'ok')
})
