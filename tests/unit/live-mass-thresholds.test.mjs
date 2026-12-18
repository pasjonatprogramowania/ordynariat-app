/**
 * Testy progów regresji benchmarku (issue #596, część A/D).
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkThresholds } from '../eval/live-mass/check-thresholds.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const script = path.join(here, '..', 'eval', 'live-mass', 'check-thresholds.mjs')
const thresholds = JSON.parse(
  readFileSync(path.join(here, '..', 'eval', 'live-mass', 'thresholds.json'), 'utf8'),
)

const passing = {
  profile: 'gpu',
  files: [
    {
      file: 'synthetic-reading_fr.16k.wav',
      werVsReference: 0.12,
      cerVsReference: 0.05,
      chrfVsReference: 0.42,
      glossaryAccuracy: 0.9,
      asrRtf: 0.35,
      mtRtf: 0.2,
      ttsRtf: 0.4,
      p95: { e2eMs: 7000 },
    },
  ],
}

test('wynik w granicach progów przechodzi', () => {
  const result = checkThresholds(passing, thresholds['local-gpu'])
  assert.equal(result.passed, true)
  assert.deepEqual(result.failures, [])
})

test('przekroczenie WER, chrF, glosariusza i p95 daje listę błędów', () => {
  const bad = structuredClone(passing)
  bad.files[0].werVsReference = 0.5
  bad.files[0].chrfVsReference = 0.1
  bad.files[0].glossaryAccuracy = 0.5
  bad.files[0].p95.e2eMs = 30000
  bad.files[0].asrRtf = 1.5
  const result = checkThresholds(bad, thresholds['local-gpu'])
  assert.equal(result.passed, false)
  const metrics = result.failures.map((f) => f.metric).sort()
  assert.deepEqual(metrics, ['asrRtf', 'chrf', 'e2eP95Ms', 'glossaryAccuracy', 'wer'])
})

test('wartość równa progowi przechodzi (p95 = limit)', () => {
  const edge = structuredClone(passing)
  edge.files[0].p95.e2eMs = thresholds['local-gpu'].maxE2eP95Ms
  assert.equal(checkThresholds(edge, thresholds['local-gpu']).passed, true)
})

test('brak wymaganych metryk (WER, p95) nie daje OK', () => {
  const empty = { profile: 'gpu', files: [{ file: 'x.wav' }] }
  const result = checkThresholds(empty, thresholds['local-gpu'])
  assert.equal(result.passed, false)
  assert.ok(result.missing?.includes('wer'))
  assert.ok(result.missing?.includes('e2eP95Ms'))
})

test('CLI: kod 1 przy przekroczeniu i 0 w granicach', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bench-thresholds-'))
  try {
    const run = () => spawnSync(process.execPath, [script], { env: { ...process.env, BENCH_OUT: dir } })
    writeFileSync(path.join(dir, 'local-gpu.json'), JSON.stringify(passing))
    assert.equal(run().status, 0)
    const bad = structuredClone(passing)
    bad.files[0].werVsReference = 0.99
    writeFileSync(path.join(dir, 'local-gpu.json'), JSON.stringify(bad))
    const failed = run()
    assert.equal(failed.status, 1)
    assert.match(String(failed.stdout) + String(failed.stderr), /wer/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('thresholds.json ma profile local-gpu i local-cpu', () => {
  assert.ok(thresholds['local-gpu'])
  assert.ok(thresholds['local-cpu'])
  assert.ok(thresholds['local-gpu'].maxE2eP95Ms > 0)
})
