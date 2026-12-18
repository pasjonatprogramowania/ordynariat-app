/**
 * Testy runnera macierzy benchmarku (issue #598).
 * Bez modeli/sieci: runCombo jest atrapą.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
    { id: 'normalization', variants: [{ id: 'none' }, { id: 'rms-agc' }] },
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

test('plan eliminacji: etapy w kolejności, z listą wariantów i keepTopN', () => {
  const plan = buildEliminationPlan(matrix)
  assert.equal(plan.length, 6)
  assert.deepEqual(
    plan.map((p) => p.stageId),
    ['noiseReduction', 'vad', 'normalization', 'stt', 'mt', 'tts'],
  )
  const noise = plan.find((p) => p.stageId === 'noiseReduction')
  assert.equal(noise.keepTopN, 1)
  assert.deepEqual(noise.variants.slice().sort(), ['gate-hpf', 'none'])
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
  // koszt brakujący = gorszy niż limit (2x limit; przy limicie 0 stała kara)
  const online = { maxE2eP95Ms: 15000, maxCostPerHourUsd: 5 }
  const wCost = { ...w, cost: 0.5 }
  assert.ok(
    scoreCombo({ ...good, costPerHourUsd: null }, wCost, online) >
      scoreCombo({ ...good, costPerHourUsd: 5 }, wCost, online),
  )
  const free = { maxE2eP95Ms: 15000, maxCostPerHourUsd: 0 }
  assert.ok(
    scoreCombo({ ...good, costPerHourUsd: undefined }, wCost, free) >
      scoreCombo({ ...good, costPerHourUsd: 0 }, wCost, free),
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

test('runMatrix: wznowienie przelicza score z zapisanych metryk (zmiana wag zmienia ranking)', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bench-matrix-'))
  try {
    const seen = new Set()
    const runCombo = async (combo) => {
      const key = comboKey(combo)
      assert.equal(seen.has(key), false, `kombinacja policzona dwa razy: ${key}`)
      seen.add(key)
      // s1: dokładniejsze, wolniejsze; s2: słabszy WER, ale szybsze
      return combo.stt === 's2'
        ? { ...good, wer: 0.05, p95E2eMs: 12000 }
        : { ...good, wer: 0.3, p95E2eMs: 3000 }
    }
    const first = await runMatrix({ matrix, outDir: dir, profileName: 'gpu', runCombo })
    const rankOf = (report) =>
      report.elimination
        .find((e) => e.stageId === 'stt')
        .ranked.slice()
        .sort((a, b) => a.score - b.score)
        .map((r) => r.variant)
    assert.deepEqual(rankOf(first), ['s1', 's2'])

    // ta sama macierz, ale WER waży dużo więcej -> ranking się odwraca
    const heavier = { ...matrix, weights: { ...matrix.weights, wer: 5.0, p95: 0.01 } }
    const second = await runMatrix({ matrix: heavier, outDir: dir, profileName: 'gpu', runCombo })
    assert.deepEqual(rankOf(second), ['s2', 's1'])
    // score w raporcie jest przeliczony bieżącymi wagami, nie wczytany ze starego pliku
    const s2 = second.results.find((r) => r.combo.stt === 's2')
    assert.equal(s2.score, scoreCombo(s2.metrics, heavier.weights, matrix.profiles.gpu))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runMatrix: ucięty plik wyniku i niezgodne combo/profil = kombinacja liczona ponownie', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bench-matrix-'))
  try {
    let calls = 0
    const runCombo = async () => {
      calls += 1
      return { ...good }
    }
    const first = await runMatrix({ matrix, outDir: dir, profileName: 'gpu', runCombo })
    const callsAfter = calls
    // nazwa pliku = sha1 klucza kombinacji, klucz jest też w JSON
    const files = readdirSync(dir).filter((f) => f.endsWith('.json') && !f.includes('-report'))
    assert.ok(files.length >= 1)
    assert.match(files[0], /^[0-9a-f]{40}\.json$/)
    const record = JSON.parse(readFileSync(path.join(dir, files[0]), 'utf8'))
    assert.equal(files[0], `${createHash('sha1').update(record.key).digest('hex')}.json`)

    // ucięty JSON -> nie jest „zrobione"
    writeFileSync(path.join(dir, files[0]), '{"profile":"gpu","combo":')
    await runMatrix({ matrix, outDir: dir, profileName: 'gpu', runCombo })
    assert.equal(calls, callsAfter + 1, 'ucięty plik ma być policzony ponownie')

    // niezgodne combo w pliku -> też ponownie
    const files2 = readdirSync(dir).filter((f) => f.endsWith('.json') && !f.includes('-report'))
    const target = files2
      .map((f) => ({ f, r: JSON.parse(readFileSync(path.join(dir, f), 'utf8')) }))
      .find(({ r }) => r.key && r.combo.stt !== 's2')
    const tampered = { ...target.r, combo: { ...target.r.combo, stt: 's2' } }
    writeFileSync(path.join(dir, target.f), JSON.stringify(tampered))
    const before = calls
    await runMatrix({ matrix, outDir: dir, profileName: 'gpu', runCombo })
    assert.equal(calls, before + 1, 'niezgodne combo ma być policzone ponownie')
    assert.ok(first.results.length > 0)
    // brak plików tymczasowych po zapisie atomowym
    assert.equal(readdirSync(dir).filter((f) => f.endsWith('.tmp')).length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runMatrix: profil online bierze tylko warianty online (i odwrotnie lokalny)', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bench-matrix-'))
  try {
    const m = {
      version: 1,
      baseline: { stt: 'local-a' },
      baselineOnline: { stt: 'online-a' },
      elimination: { keepTopN: 1 },
      weights: matrix.weights,
      stages: [
        {
          id: 'stt',
          variants: [
            { id: 'local-a', kind: 'local' },
            { id: 'online-a', kind: 'online' },
          ],
        },
      ],
      profiles: {
        gpu: { kind: 'local', maxE2eP95Ms: 15000 },
        'online-tani': { kind: 'online', maxE2eP95Ms: 15000, maxCostPerHourUsd: 5 },
      },
    }
    const localSeen = []
    await runMatrix({
      matrix: m,
      outDir: dir,
      profileName: 'gpu',
      runCombo: async (combo) => {
        localSeen.push(combo.stt)
        return { ...good }
      },
    })
    assert.deepEqual([...new Set(localSeen)], ['local-a'])
    const onlineSeen = []
    await runMatrix({
      matrix: m,
      outDir: dir,
      profileName: 'online-tani',
      runCombo: async (combo) => {
        onlineSeen.push(combo.stt)
        return { ...good }
      },
    })
    assert.deepEqual([...new Set(onlineSeen)], ['online-a'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runMatrix: kolejny etap liczy kombinacje na zwycięzcy poprzedniego (sekwencyjnie)', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bench-matrix-'))
  try {
    const combos = []
    const runCombo = async (combo) => {
      combos.push({ ...combo })
      // redukcja szumu poprawia WER -> gate-hpf wygrywa etap
      return combo.noiseReduction === 'gate-hpf' ? { ...good, wer: 0.05 } : { ...good, wer: 0.3 }
    }
    await runMatrix({ matrix, outDir: dir, profileName: 'gpu', runCombo })
    const nonBaselineStt = combos.filter((c) => c.stt !== matrix.baseline.stt)
    assert.ok(nonBaselineStt.length > 0)
    // STT oceniane po wybraniu redukcji szumu z poprzedniego etapu
    for (const c of nonBaselineStt) assert.equal(c.noiseReduction, 'gate-hpf', JSON.stringify(c))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('runMatrix: front Pareto i zwycięzca wg wag profilu (tylko wagi rozstrzygają)', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bench-matrix-'))
  try {
    const m = {
      version: 1,
      baseline: { stt: 's1', mt: 'm1' },
      elimination: { keepTopN: 2 },
      weights: { wer: 0.3, cer: 0.1, chrf: 0.15, glossary: 0.2, p95: 0.15, rtf: 0.1, cost: 0 },
      stages: [
        { id: 'stt', variants: [{ id: 's1' }, { id: 's2' }] },
        { id: 'mt', variants: [{ id: 'm1' }] },
      ],
      profiles: {
        'online-tani': {
          kind: 'online',
          maxE2eP95Ms: 15000,
          maxCostPerHourUsd: 5,
          weights: { wer: 0.1, cer: 0.05, chrf: 0.05, glossary: 0.05, p95: 0.05, rtf: 0, cost: 0.7 },
        },
        'online-najlepszy': {
          kind: 'online',
          maxE2eP95Ms: 15000,
          maxCostPerHourUsd: 5,
          weights: { wer: 0.5, cer: 0.1, chrf: 0.1, glossary: 0.1, p95: 0.1, rtf: 0, cost: 0 },
        },
      },
    }
    const runCombo = async (combo) =>
      combo.stt === 's1'
        ? { ...good, wer: 0, cer: 0, chrf: 1, glossaryAccuracy: 1, costPerHourUsd: 3 }
        : { ...good, wer: 0.25, chrf: 0.6, glossaryAccuracy: 0.6, costPerHourUsd: 0.1 }
    const cheap = await runMatrix({ matrix: m, outDir: dir, profileName: 'online-tani', runCombo })
    const best = await runMatrix({ matrix: m, outDir: dir, profileName: 'online-najlepszy', runCombo })
    // obie kombinacje mieszczą się w limitach; rozstrzygają tylko wagi
    assert.equal(cheap.winner.combo.stt, 's2')
    assert.equal(best.winner.combo.stt, 's1')
    // front Pareto zawiera kompromis jakość vs koszt
    assert.equal(cheap.front.length, 2)
    assert.deepEqual(cheap.front.map((f) => f.combo.stt).sort(), ['s1', 's2'])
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
      if (combo.normalization === 'rms-agc') return { ...good, costPerHourUsd: 9 }
      return good
    }
    const report = await runMatrix({ matrix, outDir: dir, profileName: 'gpu', runCombo })
    const rejected = report.results.filter((r) => !r.constraints.ok)
    assert.ok(rejected.some((r) => r.combo.stt === 's2'))
    assert.ok(rejected.some((r) => r.combo.vad === 'b-560'))
    // finaliści nie zawierają odrzuconych wariantów żadnego etapu
    const rejectedByStage = report.elimination.map((s) => [s.stageId, new Set(s.rejected)])
    assert.ok(report.finalists.length > 0)
    for (const finalist of report.finalists) {
      for (const [stageId, rejected] of rejectedByStage) {
        assert.equal(
          rejected.has(finalist.combo[stageId]),
          false,
          `${stageId}=${finalist.combo[stageId]} odrzucony, a jest w finalistach`,
        )
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
