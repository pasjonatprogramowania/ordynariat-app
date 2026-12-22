// Kontrakt osobnego przebiegu WebKit/mobile-safari i polityki ponowień (#397, ADR-0006).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const PLAYWRIGHT_CLI = join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js')

function readWorkflow(name) {
  return YAML.parse(readFileSync(join(ROOT, '.github', 'workflows', name), 'utf8'))
}

function stepText(job) {
  return (job?.steps ?? []).map((step) => `${step.name ?? ''}\n${step.run ?? ''}`).join('\n')
}

function webkitRetries(ci) {
  const env = { ...process.env }
  if (ci === undefined) delete env.CI
  else env.CI = ci

  const result = spawnSync(
    process.execPath,
    [PLAYWRIGHT_CLI, 'test', '--list', '--project=webkit', '--reporter=json', 'tests/e2e/smoke.spec.ts'],
    { cwd: ROOT, env, encoding: 'utf8', timeout: 30_000 },
  )
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`)
  const config = JSON.parse(result.stdout)
  return config.config.projects.find((project) => project.name === 'webkit')?.retries
}

test('WebKit działa cyklicznie, ręcznie i tylko dla PR z etykietą test:webkit', () => {
  const workflow = readWorkflow('e2e-webkit.yml')
  const triggers = workflow.true ?? workflow.on
  assert.ok(triggers.schedule.length > 0, 'brak harmonogramu')
  assert.ok('workflow_dispatch' in triggers, 'brak uruchomienia ręcznego')
  assert.deepEqual(triggers.pull_request.types.sort(), ['labeled', 'opened', 'reopened', 'synchronize'])

  const condition = String(workflow.jobs['e2e-webkit'].if)
  assert.match(condition, /github\.event_name != 'pull_request'/)
  assert.match(condition, /contains\(github\.event\.pull_request\.labels\.\*\.name, 'test:webkit'\)/)
})

test('job instaluje WebKit i wykonuje krytyczne scenariusze na desktopie oraz iPhonie', () => {
  const workflow = readWorkflow('e2e-webkit.yml')
  const text = stepText(workflow.jobs['e2e-webkit'])
  assert.match(text, /playwright install --with-deps webkit/)
  assert.match(text, /--project=webkit/)
  assert.match(text, /--project=mobile-safari/)
  for (const spec of [
    'login-otp.spec.ts',
    'smoke.spec.ts',
    'mobile.spec.ts',
    'responsive.spec.ts',
    'chat-v2.spec.ts',
    'menu-tabs.spec.ts',
  ]) {
    assert.ok(text.includes(`tests/e2e/${spec}`), `brak scenariusza ${spec}`)
  }
})

test('nieudany WebKit publikuje raport Playwright i logi compose', () => {
  const workflow = readWorkflow('e2e-webkit.yml')
  const upload = workflow.jobs['e2e-webkit'].steps.find((step) =>
    String(step.uses ?? '').startsWith('actions/upload-artifact@'),
  )
  assert.equal(upload.if, 'failure()')
  assert.match(upload.with.path, /playwright-report/)
  assert.match(upload.with.path, /test-results/)
  assert.match(upload.with.path, /compose-logs\.txt/)
})

test('główna bramka zachowuje mobilne scenariusze Pixel 7', () => {
  const ci = readWorkflow('ci.yml')
  const text = stepText(ci.jobs['e2e-shards'])
  assert.match(text, /--project=pixel-7 tests\/e2e\/mobile\.spec\.ts tests\/e2e\/smoke\.spec\.ts/)
})

test('poza CI Playwright nie ponawia testów', () => {
  assert.equal(webkitRetries(undefined), 0)
})

test('CI zachowuje jedno ponowienie', () => {
  assert.equal(webkitRetries('1'), 1)
})

test('WebKit włącza demo-login, żeby scenariusze czatu nie były pomijane', () => {
  const job = readWorkflow('e2e-webkit.yml').jobs['e2e-webkit']
  assert.equal(job.env.DEMO_LOGIN_ENABLED, 'true')
})

test('inna etykieta na PR nie anuluje trwającego przebiegu WebKit', () => {
  const workflow = readWorkflow('e2e-webkit.yml')
  assert.equal(workflow.concurrency, undefined)
  assert.equal(workflow.jobs['e2e-webkit'].concurrency['cancel-in-progress'], true)
})
