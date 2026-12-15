import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../../../scripts/model-matrix.mjs', import.meta.url))

const run = (args) => execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' })

test('model-matrix: --backend wasm --json zapisuje wynik bez pobierania modeli (#463)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'model-matrix-'))
  try {
    const out = join(dir, 'matrix.json')
    run(['--backend', 'wasm', '--json', out])
    const report = JSON.parse(readFileSync(out, 'utf8'))
    assert.equal(report.backend, 'wasm')
    assert.equal(report.ok, true)
    const small = report.rows.find((row) => row.profile === 'desktop-no-gpu' && row.model === 'small')
    assert.equal(small.outcome, 'guard')
    assert.ok(report.rows.every((row) => row.backend === 'wasm'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('model-matrix: --model filtruje, a tabela trafia na stdout', () => {
  const stdout = run(['--backend', 'gpu', '--model', 'medium'])
  assert.match(stdout, /medium/)
  assert.doesNotMatch(stdout, /\| small \|/)
})

test('model-matrix: nieznany backend kończy się błędem', () => {
  assert.throws(() => run(['--backend', 'cuda']), /status 2|Command failed/)
})
