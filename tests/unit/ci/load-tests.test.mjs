// Kontrakt testów obciążeniowych k6, ich workflow i braku k6 w npm (#558, ADR-0111).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const WORKFLOW = join(ROOT, '.github', 'workflows', 'load-test.yml')
const LOAD_FILES = [
  'README.md',
  'common.js',
  'steady.js',
  'burst.js',
  'seed-load.mjs',
  'collect-telemetry.sh',
]

function read(path) {
  return readFileSync(join(ROOT, path), 'utf8')
}

test('wszystkie pliki testów obciążeniowych i workflow istnieją', () => {
  for (const file of LOAD_FILES) {
    assert.ok(existsSync(join(ROOT, 'tests', 'load', file)), `brak tests/load/${file}`)
  }
  assert.ok(existsSync(WORKFLOW), 'brak .github/workflows/load-test.yml')
})

test('workflow uruchamia się wyłącznie ręcznie (workflow_dispatch)', () => {
  const workflow = YAML.parse(readFileSync(WORKFLOW, 'utf8'))
  const triggers = workflow.true ?? workflow.on
  assert.deepEqual(Object.keys(triggers), ['workflow_dispatch'])
})

test('workflow ma wybór scenariusza, VU i czasu trwania', () => {
  const workflow = YAML.parse(readFileSync(WORKFLOW, 'utf8'))
  const inputs = (workflow.true ?? workflow.on).workflow_dispatch.inputs
  assert.deepEqual(inputs.scenario.options, ['steady', 'burst'])
  assert.equal(inputs.scenario.default, 'steady')
  assert.equal(inputs.vus.default, '50')
  assert.equal(inputs.duration.default, '5m')
})

test('common.js zawiera progi SLA', () => {
  const text = read('tests/load/common.js')
  for (const threshold of ['p(95)<500', 'p(99)<1000', 'rate<0.01', 'count==0']) {
    assert.ok(text.includes(threshold), `brak progu ${threshold}`)
  }
})

test('seed-load.mjs nie ma twardo zakodowanego hasła i używa example.com', () => {
  const text = read('tests/load/seed-load.mjs')
  assert.match(text, /example\.com/, 'seed musi używać fikcyjnej domeny example.com')
  assert.match(text, /PB_ADMIN_PASSWORD/, 'hasło administratora pochodzi ze zmiennej środowiskowej')
  assert.doesNotMatch(text, /password\w*\s*[:=]\s*['"][^'"]+['"]/i, 'twardo zakodowane hasło')
  assert.doesNotMatch(
    text,
    /(admin|secret|token)\w*\s*=\s*['"][a-z0-9!@#$%^&*]{8,}['"]/i,
    'twardo zakodowany sekret',
  )
})

test('k6 nie jest zależnością npm', () => {
  const pkg = JSON.parse(read('package.json'))
  const deps = {
    ...pkg.dependencies,
    ...pkg.devDependencies,
    ...pkg.optionalDependencies,
    ...pkg.peerDependencies,
  }
  assert.ok(
    !Object.keys(deps).some((name) => name === 'k6' || name.startsWith('k6-')),
    'k6 musi być obrazem/binarką, nie paczką npm',
  )
})
