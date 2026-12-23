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
import YAML from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const SCRIPT = join(ROOT, 'scripts', 'ci', 'apt-install.sh')
const CI_PATH = join(ROOT, '.github', 'workflows', 'ci.yml')
const BROADCASTER_PATH = join(ROOT, '.github', 'workflows', 'broadcaster.yml')
// Zapas po limicie, zanim timeout wyśle SIGKILL (-k 5).
const KILL_GRACE_SECONDS = 5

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
# Update może zjeść większość limitu - tak sprawdzamy, ile zostaje instalacji.
if [[ "$*" == *" update" ]]; then
  sleep "\${FAKE_UPDATE_SLEEP:-0}"
fi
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
      // Bez tego nieudana próba sięgałaby po prawdziwą listę luster maszyny.
      APT_MIRRORS_FILE: posix(join(dir, 'brak-listy-luster.txt')),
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
  const firstTimeout = calls.findIndex((line) => line.startsWith('timeout:'))
  const repair = calls.findIndex((line) => line.startsWith('dpkg: --configure -a'))
  const nextUpdate = calls.findIndex(
    (line, index) => index > repair && line.startsWith('apt-get:') && line.endsWith(' update'),
  )
  assert.ok(firstTimeout >= 0 && repair > firstTimeout, 'dpkg ma być naprawiony po przerwanej próbie')
  assert.ok(nextUpdate > repair, 'naprawa dpkg ma być przed następną próbą')
  // Naprawa też ma limit - inaczej zawieszony dpkg trzyma cały job.
  assert.match(calls.join('\n'), /timeout: -k 5 \d+ env DEBIAN_FRONTEND=noninteractive dpkg --configure -a/)
})

test('install dostaje resztę limitu próby, a nie pełny limit', (t) => {
  const { env, log } = createFakes(t, { APT_ATTEMPT_SECONDS: '5', FAKE_UPDATE_SLEEP: '4' })
  const result = runScript(env, ['ffmpeg'])
  assert.equal(result.status, 0, result.stderr)
  const limits = readLog(log)
    .filter((line) => line.startsWith('timeout:') && line.includes('apt-get'))
    .map((line) => Number(line.split(' ')[3]))
  assert.equal(limits.length, 2)
  assert.equal(limits[0], 5)
  assert.equal(limits[1], 1, 'install ma dostać resztę limitu, nie pełne 5 s')
})

const AZURE_MIRROR = 'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n'
const BACKUP_MIRROR = 'https://archive.ubuntu.com/ubuntu/\tpriority:2\n'

test('po nieudanej próbie następna omija powolne lustro Azure', (t) => {
  const { env, log } = createFakes(t, { FAKE_APT_FAIL_TIMES: '1' })
  const mirrors = `${log}.mirrors`
  writeFileSync(mirrors, AZURE_MIRROR + BACKUP_MIRROR)
  const result = runScript({ ...env, APT_MIRRORS_FILE: posix(mirrors) }, ['age'])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(readFileSync(mirrors, 'utf8'), BACKUP_MIRROR)
})

test('udana pierwsza próba i brak lustra zapasowego: lista luster bez zmian', (t) => {
  for (const [failTimes, content] of [
    ['0', AZURE_MIRROR + BACKUP_MIRROR],
    ['1', AZURE_MIRROR],
    ['1', `# opis: https://example.com\n${AZURE_MIRROR}`],
  ]) {
    const { env, log } = createFakes(t, { FAKE_APT_FAIL_TIMES: failTimes })
    const mirrors = `${log}.mirrors`
    writeFileSync(mirrors, content)
    const result = runScript({ ...env, APT_MIRRORS_FILE: posix(mirrors) }, ['age'])
    assert.equal(result.status, 0, result.stderr)
    assert.equal(readFileSync(mirrors, 'utf8'), content)
  }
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

test('ci.yml i broadcaster.yml nie wywołują apt-get bezpośrednio', () => {
  for (const path of [CI_PATH, BROADCASTER_PATH]) {
    assert.doesNotMatch(
      readFileSync(path, 'utf8'),
      /apt-get/,
      `${path}: pakiety instaluje tylko scripts/ci/apt-install.sh`,
    )
  }
})

test('ci.yml i broadcaster.yml: krok apt-install.sh po checkout, z timeoutem w budżecie i poniżej limitu joba', () => {
  const script = readFileSync(SCRIPT, 'utf8')
  const attemptMatch = /APT_ATTEMPT_SECONDS:-(\d+)/.exec(script)
  const repairMatch = /REPAIR_TIMEOUT_SECONDS=(\d+)/.exec(script)
  assert.ok(attemptMatch, 'skrypt ma domyślny APT_ATTEMPT_SECONDS')
  assert.ok(repairMatch, 'skrypt ma limit naprawy dpkg w stałej')
  const attempt = Number(attemptMatch[1])
  const repair = Number(repairMatch[1])
  const allJobs = [CI_PATH, BROADCASTER_PATH].flatMap((path) =>
    Object.entries(YAML.parse(readFileSync(path, 'utf8')).jobs),
  )
  const jobs = allJobs.filter(([, job]) =>
    (job.steps ?? []).some((step) => /scripts\/ci\/apt-install\.sh/.test(String(step.run ?? ''))),
  )
  const ids = jobs.map(([id]) => id)
  assert.ok(ids.includes('test'), 'job test ma instalować pakiety przez apt-install.sh')
  assert.ok(
    ids.includes('integration-shards'),
    'shardy integracyjne mają instalować pakiety przez apt-install.sh',
  )
  for (const id of ['check', 'desktop']) {
    assert.ok(ids.includes(id), `broadcaster.yml: job ${id} ma instalować pakiety przez apt-install.sh`)
  }
  // #788: ffmpeg z zależnościami to 68 MB, a lustro oddawało miejscami 110 kB/s. Pobrane pakiety
  // przechodzą między próbami, więc wszystkie trzy razem muszą na to wystarczyć.
  assert.ok(3 * attempt >= 68_300 / 110, `3 próby po ${attempt} s nie wystarczą na wolne pobieranie`)
  // Najgorszy przypadek: 3 próby (update + install) i 2 naprawy dpkg, każda z zapasem na SIGKILL.
  const worstCase = 3 * (attempt + KILL_GRACE_SECONDS) + 2 * (repair + KILL_GRACE_SECONDS)
  for (const [id, job] of jobs) {
    const steps = job.steps ?? []
    const aptIndex = steps.findIndex((step) => /scripts\/ci\/apt-install\.sh/.test(String(step.run ?? '')))
    const checkoutIndex = steps.findIndex((step) => /actions\/checkout/.test(String(step.uses ?? '')))
    assert.ok(checkoutIndex >= 0 && aptIndex > checkoutIndex, `${id}: apt-install.sh ma być po checkout`)
    const stepLimit = steps[aptIndex]['timeout-minutes']
    assert.equal(typeof stepLimit, 'number', `${id}: krok apt-install.sh musi mieć timeout-minutes`)
    assert.ok(
      worstCase <= stepLimit * 60,
      `${id}: najgorszy czas ${worstCase}s przekracza timeout kroku ${stepLimit} min`,
    )
    assert.ok(stepLimit < job['timeout-minutes'], `${id}: timeout kroku musi być niższy niż timeout joba`)
  }
})
