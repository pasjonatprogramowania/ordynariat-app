// Wdrożenie nie zgłasza sukcesu, gdy docker compose pull albo up -d się nie udały (#966).
// deploy.sh wywołuje bring_up w `if ! wait_for_images || ! bring_up`. Wtedy Bash wyłącza
// set -e w całej funkcji, więc błąd każdego polecenia trzeba sprawdzić jawnie.
// Test kopiuje deploy.sh do katalogu tymczasowego z atrapami docker, curl, timeout,
// backup, smoke i rollback. Prawdziwy docker, ssh ani wdrożenie nie są uruchamiane.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const DEPLOY_SCRIPT = join(ROOT, 'infra', 'scripts', 'deploy.sh')
const IMAGE_TAG_LIB = join(ROOT, 'infra', 'scripts', 'lib', 'image-tag.sh')
const PREV_TAG = 'v1.2.2'
const NEW_TAG = 'v1.2.3'
// Zmienne sterujące wdrożeniem z otoczenia nie mogą zmienić ścieżek ani wyniku testu.
const DEPLOY_VARS = [
  'TAG',
  'DEPLOY_ENV',
  'ENV_FILE',
  'BASE_URL',
  'IMAGE_REGISTRY',
  'COMPOSE_EXTRA_FILE',
  'IMAGE_WAIT_SECONDS',
]
// Na Windows bash z PATH bywa WSL, który nie widzi atrap z PATH Windows. Test działa
// tylko z Git Bash (OSTYPE=msys) albo z bashem na Linuksie.
const BASH_OK = (() => {
  const probe = spawnSync('bash', ['-c', 'printf %s "$OSTYPE"'], { encoding: 'utf8' })
  if (probe.error || probe.status !== 0) return false
  return process.platform !== 'win32' || probe.stdout === 'msys'
})()
const SKIP = BASH_OK ? false : 'wymaga Git Bash na Windows albo bash na Linuksie'

// Atrapy zapisują każde wywołanie do FAKE_LOG. Kod wyjścia docker sterują FAKE_PULL_EXIT i FAKE_UP_EXIT.
const FAKE_DOCKER = `#!/usr/bin/env bash
echo "docker: $*" >> "$FAKE_LOG"
case "$*" in
  *" pull") exit "\${FAKE_PULL_EXIT:-0}" ;;
  *" up -d") exit "\${FAKE_UP_EXIT:-0}" ;;
  *" ps --format "*)
    echo "ghcr.io/example/ordynariat-api:\${FAKE_RUNNING_TAG:-${NEW_TAG}}"
    echo "ghcr.io/example/ordynariat-web:${NEW_TAG}"
    echo "caddy:2"
    ;;
esac
exit 0
`
// Atrapa timeout: pomija limit czasu i uruchamia polecenie. Kod wyjścia przechodzi bez zmian.
const FAKE_TIMEOUT = `#!/usr/bin/env bash
shift
exec "$@"
`
const FAKE_CURL = `#!/usr/bin/env bash
echo "curl: $*" >> "$FAKE_LOG"
exit 0
`
const FAKE_BACKUP = `#!/usr/bin/env bash
echo "backup: $*" >> "$FAKE_LOG"
exit 0
`
const FAKE_SMOKE = `#!/usr/bin/env bash
echo "smoke: $*" >> "$FAKE_LOG"
exit 0
`
const FAKE_ROLLBACK = `#!/usr/bin/env bash
echo "rollback: $*" >> "$FAKE_LOG"
exit "\${FAKE_ROLLBACK_EXIT:-0}"
`

function posix(path) {
  return path.split('\\').join('/')
}

function writeExecutable(file, source) {
  writeFileSync(file, source)
  chmodSync(file, 0o755)
}

// Katalog tymczasowy udaje repo: deploy.sh liczy ROOT od swojej ścieżki, więc .env,
// backup, smoke i rollback są w nim, a nie w prawdziwym repo.
function createRepo(t, extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-exit-status-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const scripts = join(dir, 'infra', 'scripts')
  const bin = join(dir, 'bin')
  const log = join(dir, 'calls.log')
  mkdirSync(join(scripts, 'lib'), { recursive: true })
  mkdirSync(bin)
  copyFileSync(DEPLOY_SCRIPT, join(scripts, 'deploy.sh'))
  copyFileSync(IMAGE_TAG_LIB, join(scripts, 'lib', 'image-tag.sh'))
  writeExecutable(join(scripts, 'backup.sh'), FAKE_BACKUP)
  writeExecutable(join(scripts, 'smoke.sh'), FAKE_SMOKE)
  writeExecutable(join(scripts, 'rollback.sh'), FAKE_ROLLBACK)
  writeExecutable(join(bin, 'docker'), FAKE_DOCKER)
  writeExecutable(join(bin, 'timeout'), FAKE_TIMEOUT)
  writeExecutable(join(bin, 'curl'), FAKE_CURL)
  writeFileSync(join(dir, '.env'), `IMAGE_TAG=${PREV_TAG}\n`)
  writeFileSync(log, '')
  const env = { ...process.env }
  for (const key of DEPLOY_VARS) delete env[key]
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH'
  env[pathKey] = `${posix(bin)}${delimiter}${process.env[pathKey] ?? ''}`
  return {
    dir,
    log,
    script: posix(join(scripts, 'deploy.sh')),
    env: { ...env, FAKE_LOG: posix(log), ...extraEnv },
  }
}

function runDeploy(repo) {
  return spawnSync('bash', [repo.script, NEW_TAG], {
    cwd: repo.dir,
    env: repo.env,
    encoding: 'utf8',
    timeout: 60_000,
  })
}

function readCalls(log) {
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
}

const output = (result) => `${result.stdout}${result.stderr}`
const ROLLBACK_CALL = `rollback: ${PREV_TAG} --reason auto-rollback po ${NEW_TAG}`
const isDocker = (line, suffix) => line.startsWith('docker:') && line.endsWith(suffix)

test('pull z kodem 124 (limit czasu): rollback, up -d nie startuje, kod 1', { skip: SKIP }, (t) => {
  const repo = createRepo(t, { FAKE_PULL_EXIT: '124' })
  const result = runDeploy(repo)
  const calls = readCalls(repo.log)
  assert.ok(
    calls.some((line) => isDocker(line, ' pull')),
    'atrapa pull nie została wywołana',
  )
  assert.equal(result.status, 1, output(result))
  assert.ok(calls.includes(ROLLBACK_CALL), output(result))
  assert.ok(!calls.some((line) => isDocker(line, ' up -d')), 'up -d uruchomiony po błędzie pull')
  assert.ok(!calls.some((line) => line.startsWith('smoke:')), 'smoke uruchomiony po błędzie pull')
  assert.doesNotMatch(output(result), /docker compose pull: OK|deploy finished/)
})

test('up -d z kodem 1: rollback, smoke nie startuje, kod 1', { skip: SKIP }, (t) => {
  const repo = createRepo(t, { FAKE_UP_EXIT: '1' })
  const result = runDeploy(repo)
  const calls = readCalls(repo.log)
  assert.ok(
    calls.some((line) => isDocker(line, ' up -d')),
    'atrapa up -d nie została wywołana',
  )
  assert.equal(result.status, 1, output(result))
  assert.ok(calls.includes(ROLLBACK_CALL), output(result))
  assert.ok(!calls.some((line) => line.startsWith('smoke:')), 'smoke uruchomiony po błędzie up')
  assert.doesNotMatch(output(result), /docker compose up -d: OK|deploy finished/)
})

test('poprawne wdrożenie: kod 0, bez rollbacku, IMAGE_TAG na nowym tagu', { skip: SKIP }, (t) => {
  const repo = createRepo(t)
  const result = runDeploy(repo)
  const calls = readCalls(repo.log)
  assert.equal(result.status, 0, output(result))
  assert.ok(!calls.some((line) => line.startsWith('rollback:')), 'rollback mimo sukcesu')
  assert.ok(
    calls.some((line) => line.startsWith('smoke:')),
    'brak smoke po wdrożeniu',
  )
  assert.match(output(result), /deploy finished: v1\.2\.3 działa/)
  assert.equal(readFileSync(join(repo.dir, '.env'), 'utf8'), `IMAGE_TAG=${NEW_TAG}\n`)
})

test('działający kontener ze starym obrazem: rollback, smoke nie startuje, kod 1', { skip: SKIP }, (t) => {
  const repo = createRepo(t, { FAKE_RUNNING_TAG: PREV_TAG })
  const result = runDeploy(repo)
  const calls = readCalls(repo.log)
  assert.equal(result.status, 1, output(result))
  assert.ok(calls.includes(ROLLBACK_CALL), output(result))
  assert.ok(!calls.some((line) => line.startsWith('smoke:')), 'smoke uruchomiony na starym obrazie')
  assert.match(output(result), /ordynariat-api:v1\.2\.2/)
})

test('pull i rollback nieudane: .env wraca do tagu działającej wersji', { skip: SKIP }, (t) => {
  const repo = createRepo(t, { FAKE_PULL_EXIT: '1', FAKE_ROLLBACK_EXIT: '1' })
  const result = runDeploy(repo)
  assert.equal(result.status, 1, output(result))
  assert.equal(readFileSync(join(repo.dir, '.env'), 'utf8'), `IMAGE_TAG=${PREV_TAG}\n`)
})
