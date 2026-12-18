/**
 * Testy runnera macierzy benchmarku (issue #598).
 * Bez modeli/sieci: runCombo jest atrapą.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  baselineCombo,
  buildEliminationPlan,
  checkConstraints,
  comboKey,
  runMatrix,
  scoreCombo,
} from '../eval/live-mass/matrix-runner.mjs'

const matrix = {
  version: 1,
  baseline: { noiseReduction: 'none', vad: 'b-1120', normalization: 'none', stt: 's1', mt: 'm1', tts: 't1' },
  elimination: { keepTopN: 1 },
  weights: { wer: 0.3, cer: 0.1, chrf: 0.15, glossary: 0.2, p95: 0.15, rtf: 0.1, cost: 0.0 },
  stages: [
    { id: 'noiseReduction', variants: [{ id: 'none' }, { id: 'gate-hpf' }] },
    { id: 'vad', variants: [{ id: 'b-560' }, { id: 'b-1120' }] },
    { id: 'normalization', variants: [{ id: 'none' }, { id: 'lufs' }] },
    { id: 'stt', variants: [{ id: 's1' }, { id: 's2' }] },
    { id: 'mt', variants: [{ id: 'm1' }, { id: 'm2' }] },
    { id: 'tts', variants: [{ id: 't1' }] },
  ],
  profiles: {
    gpu: {
      maxE2eP95Ms: 15000,
      maxAsrRtf: 1.0,
      maxMtRtf: 1.0,
      maxTtsRtf: 1.0,
      maxVramGiB: 8,
      maxCostPerHourUsd: 0,
    },
  },
}

const good = {
  wer: 0.1,
  cer: 0.05,
  chrf: 0.8,
  glossaryAccuracy: 0.9,
  asrRtf: 0.4,
  mtRtf: 0.2,
  ttsRtf: 0.3,
  p95E2eMs: 5000,
  vramGiB: 4,
  costPerHourUsd: 0,
}

test('baselineCombo bierze bazę z macierzy', () => {
  assert.deepEqual(baselineCombo(matrix), matrix.baseline)
})

test('plan eliminacji: per etap warianty vs baza, bez duplikatów w etapie', () => {
  const plan = buildEliminationPlan(matrix)
  assert.equal(plan.length, 6)
  const noise = plan.find((p) => p.stageId === 'noiseReduction')
  assert.equal(noise.keepTopN, 1)
  assert.deepEqual(noise.combos.map((c) => c.noiseReduction).sort(), ['gate-hpf', 'none'])
  // inne etapy zostają na bazie
  for (const c of noise.combos) assert.equal(c.stt, 's1')
  for (const step of plan) {
    const keys = step.combos.map((c) => comboKey(c))
    assert.equal(new Set(keys).size, keys.length, step.stageId)
  }
})

test('checkConstraints odrzuca p95, RTF, VRAM i koszt', () => {
  const profile = matrix.profiles.gpu
  assert.equal(checkConstraints(good, profile).ok, true)
  for (const [patch, msg] of [
    [{ p95E2eMs: 20000 }, 'p95'],
    [{ asrRtf: 1.2 }, 'asrRtf'],
    [{ mtRtf: 1.0 }, 'mtRtf'],
    [{ ttsRtf: 2.0 }, 'ttsRtf'],
    [{ vramGiB: 12 }, 'vram'],
    [{ costPerHourUsd: 1 }, 'cost'],
  ]) {
    const r = checkConstraints({ ...good, ...patch }, profile)
    assert.equal(r.ok, false, JSON.stringify(patch))
    assert.match(r.violations.join(' '), new RegExp(msg))
  }
})

test('scoreCombo: lepsza jakość i mniejsze opóźnienie daje niższy wynik', () => {
  const limits = matrix.profiles.gpu
  const better = scoreCombo(good, matrix.weights, limits)
  const worse = scoreCombo({ ...good, wer: 0.4, p95E2eMs: 12000 }, matrix.weights, limits)
  assert.ok(better < worse)
})

test('checkConstraints: brak metryki lub NaN/Infinity przy skończonym limicie to naruszenie', () => {
  const profile = matrix.profiles.gpu
  for (const patch of [
    { p95E2eMs: null },
    { p95E2eMs: Number.NaN },
    { p95E2eMs: Number.POSITIVE_INFINITY },
    { asrRtf: null },
    { asrRtf: Number.NaN },
    { asrRtf: Number.POSITIVE_INFINITY },
    { vramGiB: undefined },
    { costPerHourUsd: Number.NaN },
  ]) {
    const r = checkConstraints({ ...good, ...patch }, profile)
    assert.equal(r.ok, false, JSON.stringify(patch))
    assert.ok(r.violations.length > 0, JSON.stringify(patch))
  }
  // brak limitu w profilu -> brak pomiaru nie jest naruszeniem
  assert.equal(checkConstraints({ ...good, ttsRtf: null }, { maxE2eP95Ms: 15000, maxTtsRtf: null }).ok, true)
})

test('scoreCombo: brak metryki gorszy niż limit (p95 = 2x limit, RTF = 2, koszt = maks. profilu)', () => {
  const limits = matrix.profiles.gpu
  const w = matrix.weights
  const base = scoreCombo(good, w, limits)
  for (const patch of [
    { p95E2eMs: null },
    { p95E2eMs: Number.NaN },
    { p95E2eMs: Number.POSITIVE_INFINITY },
    { asrRtf: null },
    { asrRtf: Number.NaN },
  ]) {
    assert.ok(scoreCombo({ ...good, ...patch }, w, limits) > base, JSON.stringify(patch))
  }
  // brak RTF nie może być równoważny dokładnie limitowi
  assert.ok(
    scoreCombo({ ...good, asrRtf: null }, w, limits) > scoreCombo({ ...good, asrRtf: 1.0 }, w, limits),
  )
  // koszt brakujący = maksymalny koszt profilu (nie darmowa wygrana)
  const online = { maxE2eP95Ms: 15000, maxCostPerHourUsd: 5 }
  const wCost = { ...w, cost: 0.5 }
  assert.equal(
    scoreCombo({ ...good, costPerHourUsd: null }, wCost, online),
    scoreCombo({ ...good, costPerHourUsd: 5 }, wCost, online),
  )
})

test('runMatrix wznawia przerwany przebieg i nie wywołuje runCombo dla gotowych', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bench-matrix-'))
  try {
    let calls = 0
    const runCombo = async (combo) => {
      calls += 1
      // gate-hpf lepsze niż none (niższy WER)
      const wer = combo.noiseReduction === 'gate-hpf' ? 0.05 : 0.2
      return { ...good, wer }
    }
    const first = await runMatrix({ matrix, outDir: dir, profileName: 'gpu', runCombo })
    const callsAfterFirst = calls
    assert.ok(callsAfterFirst > 0)
    assert.equal(first.results.length, callsAfterFirst)

    // drugi przebieg: nic nie liczy od nowa
    const second = await runMatrix({ matrix, outDir: dir, profileName: 'gpu', runCombo })
    assert.equal(calls, callsAfterFirst)
    assert.equal(second.results.length, first.results.length)

    // pliki wyników są na dysku (wznowienie = czytanie ich)
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'))
    assert.ok(files.length >= callsAfterFirst)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runMatrix odrzuca kombinacje łamiące ograniczenia (nie przechodzą do finalistów)', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bench-matrix-'))
  try {
    const runCombo = async (combo) => {
      // s2 przekracza RTF -> ma być odrzucone
      if (combo.stt === 's2') return { ...good, asrRtf: 1.5 }
      if (combo.vad === 'b-560') return { ...good, p95E2eMs: 20000 }
      if (combo.mt === 'm2') return { ...good, vramGiB: 16 }
      if (combo.normalization === 'lufs') return { ...good, costPerHourUsd: 9 }
      return good
    }
    const report = await runMatrix({ matrix, outDir: dir, profileName: 'gpu', runCombo })
    const rejected = report.results.filter((r) => !r.constraints.ok)
    assert.ok(rejected.some((r) => r.combo.stt === 's2'))
    assert.ok(rejected.some((r) => r.combo.vad === 'b-560'))
    // finaliści nie zawierają odrzuconych
    for (const stage of report.elimination) {
      for (const id of stage.rejected) {
        assert.equal(stage.kept.includes(id), false)
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
