/**
 * Testy raportu macierzy benchmarku (issue #598).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderMatrixReport, updateMatrixReportText } from '../eval/live-mass/report.mjs'

const report = {
  profile: 'gpu',
  generatedAt: '2026-12-18T10:00:00.000Z',
  elimination: [
    {
      stageId: 'noiseReduction',
      keepTopN: 1,
      kept: ['gate-hpf'],
      rejected: ['none'],
      ranked: [
        { variant: 'gate-hpf', score: 0.12, ok: true, violations: [] },
        { variant: 'none', score: 0.2, ok: true, violations: [] },
      ],
    },
    {
      stageId: 'stt',
      keepTopN: 1,
      kept: ['nemotron-q8_0'],
      rejected: ['nemotron-q4_k'],
      ranked: [
        { variant: 'nemotron-q8_0', score: 0.11, ok: true, violations: [] },
        { variant: 'nemotron-q4_k', score: 0.9, ok: false, violations: ['asrRtf 1.2 >= 1'] },
      ],
    },
  ],
  finalists: [
    {
      combo: { noiseReduction: 'gate-hpf', stt: 'nemotron-q8_0' },
      score: 0.11,
      ok: true,
      metrics: {
        wer: 0.1,
        cer: 0.05,
        chrf: 0.8,
        glossaryAccuracy: 0.9,
        p95E2eMs: 5000,
        asrRtf: 0.4,
        mtRtf: 0.2,
        ttsRtf: 0.3,
        costPerHourUsd: 0,
      },
    },
  ],
  front: [
    {
      combo: { noiseReduction: 'gate-hpf', stt: 'nemotron-q8_0' },
      score: 0.11,
      ok: true,
      metrics: { wer: 0.1, p95E2eMs: 5000, costPerHourUsd: 0 },
    },
    {
      combo: { noiseReduction: 'none', stt: 'nemotron-q8_0' },
      score: 0.2,
      ok: true,
      metrics: { wer: 0.15, p95E2eMs: 4000, costPerHourUsd: 0 },
    },
  ],
  winner: {
    combo: { noiseReduction: 'gate-hpf', stt: 'nemotron-q8_0' },
    score: 0.11,
    ok: true,
    metrics: {
      wer: 0.1,
      cer: 0.05,
      chrf: 0.8,
      glossaryAccuracy: 0.9,
      p95E2eMs: 5000,
      asrRtf: 0.4,
      mtRtf: 0.2,
      ttsRtf: 0.3,
      costPerHourUsd: 0,
    },
  },
}

test('renderMatrixReport zawiera eliminację, finalistów i zwycięzcę', () => {
  const md = renderMatrixReport({ reports: [report], date: '2026-12-18' })
  assert.match(md, /<!-- matrix:start -->/)
  assert.match(md, /<!-- matrix:end -->/)
  assert.match(md, /Eliminacja etapami/)
  assert.match(md, /noiseReduction/)
  assert.match(md, /gate-hpf/)
  assert.match(md, /nemotron-q4_k/)
  assert.match(md, /asrRtf 1.2 >= 1/)
  assert.match(md, /Finaliści/)
  assert.match(md, /Front Pareto/)
  assert.match(md, /Zwycięzca/)
  assert.match(md, /gpu/)
  assert.match(md, /0\.100/)
})

test('updateMatrixReportText podmienia tylko sekcję matrix', () => {
  const old = '# T\n\n<!-- matrix:start -->\nstare\n<!-- matrix:end -->\n\nstopka\n'
  const next = updateMatrixReportText(old, '<!-- matrix:start -->\nnowe\n<!-- matrix:end -->\n')
  assert.equal(next, '# T\n\n<!-- matrix:start -->\nnowe\n<!-- matrix:end -->\n\nstopka\n')
  assert.throws(() => updateMatrixReportText('brak', 'x'), /matrix:start/)
})
