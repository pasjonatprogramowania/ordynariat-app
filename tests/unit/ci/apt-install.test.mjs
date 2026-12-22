// Testy scripts/ci/apt-install.sh: twardy limit czasu apt, ponawianie i naprawa dpkg (#749).
// Skrypt uruchamiamy z atrapami sudo/apt-get/dpkg/dpkg-query/timeout w tymczasowym PATH,
// więc test działa tak samo w Git Bash na Windows i w bashu na Linuksie.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const SCRIPT = join(ROOT, 'scripts', 'ci', 'apt-install.sh')

const FAKE_SUDO = `#!/usr/bin/env bash
echo "sudo: $*" >> "$FAKE_LOG"
exec "$@"
`

const FAKE_TIMEOUT = `#!/usr/bin/env bash
while [[ "$1" == -* ]]; do
  case "$1" in
    -k) shift 2 ;;
    *) shift ;;
  esac
done
limit="$1"
shift
echo "timeout: -k 5 $limit $*" >> "$FAKE_LOG"
count_file="$FAKE_STATE/timeout.count"
count=$(cat "$count_file" 2>/dev/null || echo 0)
count=$((count + 1))
echo "$count" > "$count_file"
if (( count <= \${FAKE_TIMEOUT_HANG_TIMES:-0} )); then
  exit 124
fi
exec "$@"
`

const FAKE_APT_GET = `#!/usr/bin/env bash
echo "apt-get: $*" >> "$FAKE_LOG"
count_file="$FAKE_STATE/apt.count"
count=$(cat "$count_file" 2>/dev/null || echo 0)
count=$((count + 1))
echo "$count" > "$count_file"
if (( count <= \${FAKE_APT_FAIL_TIMES:-0} )); then
  exit 100
fi
exit 0
`

const FAKE_DPKG = `#!/usr/bin/env bash
echo "dpkg: $*" >> "$FAKE_LOG"
exit 0
`

const FAKE_DPKG_QUERY = `#!/usr/bin/env bash
pkg="\${@: -1}"
for installed in $FAKE_INSTALLED; do
  if [[ "$installed" == "$pkg" ]]; then
    echo "install ok installed"
    exit 0
  fi
done
echo "unknown ok not-installed"
exit 1
`

const FAKES = {
  sudo: FAKE_SUDO,
  timeout: FAKE_TIMEOUT,
  'apt-get': FAKE_APT_GET,
  dpkg: FAKE_DPKG,
  'dpkg-query': FAKE_DPKG_QUERY,
}

function posix(path) {
  return path.split('\\').join('/')
}

function createFakes(t, extraEnv = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'apt-install-'))
  const bin = join(dir, 'bin')
  const state = join(dir, 'state')
  mkdirSync(bin)
  mkdirSync(state)
  for (const [name, source] of Object.entries(FAKES)) {
    const file = join(bin, name)
    writeFileSync(file, source)
    chmodSync(file, 0o755)
  }
  const log = join(dir, 'calls.log')
  writeFileSync(log, '')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return {
    log,
    env: {
      ...process.env,
      PATH: `${posix(bin)}${delimiter}${process.env.PATH}`,
      FAKE_LOG: posix(log),
      FAKE_STATE: posix(state),
      FAKE_APT_FAIL_TIMES: '0',
      FAKE_TIMEOUT_HANG_TIMES: '0',
      FAKE_INSTALLED: '',
      ...extraEnv,
    },
  }
}

function runScript(env, args) {
  return spawnSync('bash', [posix(SCRIPT), ...args], { env, encoding: 'utf8' })
}

function readLog(log) {
  return readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
}

function isRoot() {
  return typeof process.getuid === 'function' && process.getuid() === 0
}

function aptUpdates(calls) {
  return calls.filter((line) => line.startsWith('apt-get:') && line.endsWith(' update'))
}

function aptInstalls(calls) {
  return calls.filter((line) => line.startsWith('apt-get:') && line.includes(' install '))
}

test('pierwsza próba: update i install pod timeout z limitem i opcjami apt', (t) => {
  const { env, log } = createFakes(t, { APT_ATTEMPT_SECONDS: '7' })
  const result = runScript(env, ['ffmpeg'])
  assert.equal(result.status, 0, result.stderr)
  const calls = readLog(log)
  assert.equal(aptUpdates(calls).length, 1)
  assert.equal(aptInstalls(calls).length, 1)
  const install = aptInstalls(calls)[0]
  assert.match(install, /--no-install-recommends/)
  assert.match(install, /ffmpeg/)
  for (const option of [
    'Acquire::Retries=2',
    'Acquire::http::Timeout=15',
    'Acquire::https::Timeout=15',
    'DPkg::Lock::Timeout=30',
  ]) {
    assert.match(install, new RegExp(option.replace(/[:.]/g, '\\$&')))
  }
  assert.match(calls.join('\n'), /timeout: -k 5 7 env DEBIAN_FRONTEND=noninteractive apt-get/)
  if (!isRoot()) {
    assert.match(calls[0], /^sudo: timeout -k 5 7 env DEBIAN_FRONTEND=noninteractive apt-get/)
  }
})

test('pierwsza próba apt kończy się błędem, druga się udaje', (t) => {
  const { env, log } = createFakes(t, { FAKE_APT_FAIL_TIMES: '1' })
  const result = runScript(env, ['age'])
  assert.equal(result.status, 0, result.stderr)
  const calls = readLog(log)
  assert.equal(aptUpdates(calls).length, 2)
  assert.equal(calls.filter((line) => line.startsWith('dpkg: --configure -a')).length, 1)
  assert.match(result.stderr, /Próba 1\/3/)
})

test('przerwana próba (timeout) naprawia dpkg przed następną próbą', (t) => {
  const { env, log } = createFakes(t, { FAKE_TIMEOUT_HANG_TIMES: '1' })
  const result = runScript(env, ['sqlite3'])
  assert.equal(result.status, 0, result.stderr)
  const calls = readLog(log)
  const timeouts = calls
    .map((line, index) => (line.startsWith('timeout:') ? index : -1))
    .filter((index) => index >= 0)
  const repair = calls.findIndex((line) => line.startsWith('dpkg: --configure -a'))
  assert.ok(timeouts.length >= 2, 'oczekiwano co najmniej dwóch wywołań timeout')
  assert.ok(repair > timeouts[0] && repair < timeouts[1], 'dpkg ma być naprawiony między próbami')
})

test('trzy nieudane próby: ::error:: i kod wyjścia 1', (t) => {
  const { env, log } = createFakes(t, { FAKE_APT_FAIL_TIMES: '99' })
  const result = runScript(env, ['rsync'])
  assert.equal(result.status, 1)
  const output = `${result.stdout}${result.stderr}`
  assert.match(output, /::error::/)
  assert.match(output, /rsync/)
  assert.equal((output.match(/Próba/g) ?? []).length, 2)
  const calls = readLog(log)
  assert.equal(aptUpdates(calls).length, 3)
  assert.equal(calls.filter((line) => line.startsWith('dpkg: --configure -a')).length, 2)
})

test('wszystkie pakiety już zainstalowane: apt-get nie jest wywoływany', (t) => {
  const { env, log } = createFakes(t, { FAKE_INSTALLED: 'rsync ffmpeg' })
  const result = runScript(env, ['rsync', 'ffmpeg'])
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(readLog(log), [])
})

test('nieprawidłowa nazwa pakietu jest odrzucana bez uruchamiania apt', (t) => {
  const { env, log } = createFakes(t)
  const result = runScript(env, ['ffmpeg;rm -rf /'])
  assert.equal(result.status, 2)
  assert.match(result.stderr, /Nieprawidłowa nazwa pakietu/)
  assert.deepEqual(readLog(log), [])
})

test('ci.yml nie instaluje już pakietów bezpośrednio przez apt-get install', () => {
  const ci = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')
  assert.doesNotMatch(ci, /apt-get\s+install/)
  assert.match(ci, /scripts\/ci\/apt-install\.sh/)
})
