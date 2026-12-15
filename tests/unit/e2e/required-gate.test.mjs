// Bramka wymaganych scenariuszy E2E (#395): pominięty test w wymaganym pliku = czerwony job.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkRequired, REQUIRED_FILES } from '../../../scripts/check-e2e-required.mjs'

const GATE_SCRIPT = fileURLToPath(new URL('../../../scripts/check-e2e-required.mjs', import.meta.url))

const spec = (file, title, status, projectName = 'chromium') => ({
  file,
  title,
  tests: [{ projectName, status }],
})

const report = (specs) => ({ suites: [{ title: 'e2e', specs }] })

test('wszystkie wymagane scenariusze wykonane - brak problemów', () => {
  const { counts, problems } = checkRequired(
    report(REQUIRED_FILES.map((file) => spec(file, 'ok', 'expected'))),
  )
  assert.deepEqual(problems, [])
  assert.equal(counts.failed, 0)
  assert.equal(counts.skipped, 0)
  assert.equal(counts.passed, REQUIRED_FILES.length)
})

test('raport Playwrighta zapisuje ścieżkę względem tests/e2e (basename) - dopasowanie działa', () => {
  const { problems } = checkRequired(
    report(REQUIRED_FILES.map((file) => spec(file.replace('tests/e2e/', ''), 'ok', 'expected'))),
  )
  assert.deepEqual(problems, [])
})

test('pominięty scenariusz w wymaganym pliku failuje', () => {
  const { counts, problems } = checkRequired(
    report([spec(REQUIRED_FILES[0], 'czat E2EE', 'skipped'), spec(REQUIRED_FILES[1], 'ok', 'expected')]),
  )
  assert.equal(counts.skipped, 1)
  assert.match(problems.join('\n'), /POMINIĘTY: .*czat E2EE/)
})

test('nieudany scenariusz w wymaganym pliku failuje', () => {
  const { counts, problems } = checkRequired(report([spec(REQUIRED_FILES[0], 'czat E2EE', 'unexpected')]))
  assert.equal(counts.failed, 1)
  assert.match(problems.join('\n'), /NIEWDANY: .*czat E2EE/)
})

test('brak wyniku wymaganego pliku w raporcie failuje', () => {
  const { problems } = checkRequired(report([spec(REQUIRED_FILES[0], 'ok', 'expected')]))
  assert.match(problems.join('\n'), /BRAK WYNIKU/)
})

test('pominięty scenariusz poza listą wymaganych nie failuje', () => {
  const { problems } = checkRequired(
    report([
      ...REQUIRED_FILES.map((file) => spec(file, 'ok', 'expected')),
      spec('tests/e2e/mobile.spec.ts', 'opcjonalny', 'skipped'),
    ]),
  )
  assert.deepEqual(problems, [])
})

test('kod wyjścia: 0 gdy wymagane wykonane, 1 gdy pominięty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-e2e-gate-'))
  try {
    const passPath = join(dir, 'pass.json')
    writeFileSync(
      passPath,
      JSON.stringify(report(REQUIRED_FILES.map((file) => spec(file, 'ok', 'expected')))),
    )
    const failPath = join(dir, 'fail.json')
    writeFileSync(failPath, JSON.stringify(report([spec(REQUIRED_FILES[0], 'czat E2EE', 'skipped')])))

    assert.equal(spawnSync(process.execPath, [GATE_SCRIPT, passPath], { encoding: 'utf8' }).status, 0)
    const fail = spawnSync(process.execPath, [GATE_SCRIPT, failPath], { encoding: 'utf8' })
    assert.equal(fail.status, 1)
    assert.match(fail.stdout + fail.stderr, /POMINIĘTY|czerwona/i)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
