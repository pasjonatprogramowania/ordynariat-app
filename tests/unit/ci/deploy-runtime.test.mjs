// Testy runtime wdrożenia i rollbacku (D-10/D-11, issue #169).
// Sprawdzają kontrakty skryptów, które wykonują prawdziwe wdrożenie:
// rejestr obrazów, plik środowiska staging, Basic Auth, backup i rollback.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')

const compose = read('infra', 'docker', 'docker-compose.yml')
const drillCompose = read('infra', 'docker', 'docker-compose.drill.yml')
const stagingCaddy = read('infra', 'caddy', 'staging.caddy')
const deploy = read('infra', 'scripts', 'deploy.sh')
const rollback = read('infra', 'scripts', 'rollback.sh')
const smoke = read('infra', 'scripts', 'smoke.sh')
const drill = read('infra', 'scripts', 'verify-deploy-runtime.sh')
const workflow = read('.github', 'workflows', 'deploy-drill.yml')
const apiEntrypoint = read('apps', 'api', 'docker-entrypoint.sh')
const apiDockerfile = read('apps', 'api', 'Dockerfile')
const rootPackage = JSON.parse(read('package.json'))

/** Zakres bloku `if ... SEED_ON_START ... fi`, liczony po zagnieżdżonych `if`. */
function seedOnStartBlock(lines) {
  const start = lines.findIndex((line) => /^\s*if\b/.test(line) && line.includes('SEED_ON_START'))
  assert.notEqual(start, -1, 'brak bloku SEED_ON_START w entrypoincie')
  let depth = 0
  for (let index = start; index < lines.length; index += 1) {
    if (/^\s*if\b/.test(lines[index])) depth += 1
    if (/^\s*fi\b/.test(lines[index])) {
      depth -= 1
      if (depth === 0) return { start, end: index }
    }
  }
  assert.fail('blok SEED_ON_START nie został zamknięty')
}

test('compose pozwala wskazać rejestr obrazów (IMAGE_REGISTRY)', () => {
  for (const nazwa of ['api', 'web', 'admin']) {
    assert.match(
      compose,
      new RegExp(`\\$\\{IMAGE_REGISTRY:-ghcr\\.io/pasjonatprogramowania\\}/ordynariat-${nazwa}`),
      `brak parametru rejestru dla ${nazwa}`,
    )
  }
})

test('healthcheck Caddy wysyła Host zgodny z APP_ADDRESS', () => {
  assert.match(compose, /--header="Host: \$\$h"/)
  assert.match(compose, /APP_ADDRESS#\*:\/\//)
})

test('staging wymaga Basic Auth, ale /healthz jest bez logowania', () => {
  assert.match(stagingCaddy, /@protected not path \/healthz/)
  assert.match(stagingCaddy, /basic_auth @protected/)
})

test('smoke test obsługuje Basic Auth i unikalny e-mail OTP', () => {
  assert.match(smoke, /SMOKE_AUTH/)
  assert.match(smoke, /auth_curl\(\)/)
  assert.match(smoke, /SMOKE_EMAIL="\$\{SMOKE_EMAIL:-smoke-\$\(date -u/)
  assert.doesNotMatch(smoke, /smoke@example\.com/)
})

test('deploy.sh używa .env.staging na stagingu i rejestru z env', () => {
  assert.match(deploy, /ENV_FILE="\$\{ROOT\}\/\.env\.staging"/)
  assert.match(deploy, /IMAGE_REGISTRY="\$\{IMAGE_REGISTRY:-ghcr\.io\/pasjonatprogramowania\}"/)
  assert.match(deploy, /IMAGE_WAIT_SECONDS/)
  assert.match(deploy, /COMPOSE_EXTRA_FILE/)
})

test('deploy robi backup PRZED zmianą IMAGE_TAG', () => {
  const backup = deploy.indexOf('backup: start')
  const setTag = deploy.indexOf('set_image_tag "$NEW_TAG"')
  assert.ok(backup !== -1, 'brak kroku backupu')
  assert.ok(setTag !== -1, 'brak zmiany tagu')
  assert.ok(backup < setTag, 'backup musi poprzedzać zmianę tagu')
})

test('rollback.sh sprawdza obraz lokalnie i ma fallback bez Node', () => {
  assert.match(rollback, /docker image inspect "\$TARGET_IMAGE"/)
  assert.match(rollback, /--entrypoint node/)
  assert.match(rollback, /scripts\/check-migration-compat\.mjs/)
  assert.match(rollback, /ROLLBACK_LOG/)
})

test('SMOKE_LIVE_MASS ustawia tylko smoke; jawna flaga nie pomija 404', () => {
  // Wdrożenie i rollback nie włączają kroków transmisji same z siebie.
  assert.doesNotMatch(deploy, /SMOKE_LIVE_MASS/)
  assert.doesNotMatch(rollback, /SMOKE_LIVE_MASS/)
  // Domyślnie (bez flagi) kroki 9-11 są pomijane.
  assert.match(smoke, /SMOKE_LIVE_MASS="\$\{SMOKE_LIVE_MASS:-0\}"/)
  // Jedyny SKIP wynika z braku flagi. 404 endpointu statusu przy jawnej
  // SMOKE_LIVE_MASS=1 to FAIL (brak trasy / zły deploy), nie SKIP.
  const skipReasons = [...smoke.matchAll(/skip_live_mass "([^"]*)"/g)].map((match) => match[1])
  assert.deepEqual(skipReasons, ['SMOKE_LIVE_MASS!=1'])
})

test('check-migration-compat nie wywraca rollbacku przy tagu obrazu (brak refu gita)', () => {
  const wynik = execFileSync(
    process.execPath,
    ['scripts/check-migration-compat.mjs', '--from', 'tag-obrazu-ktory-nie-jest-refem', '--to', 'inny'],
    { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
  assert.match(wynik, /OK: brak naruszeń kompatybilności/)
})

test('workflow drill używa prawdziwego skryptu i nie zawiera sekretów', () => {
  const yaml = YAML.parse(workflow)
  assert.ok(yaml.jobs?.drill, 'brak joba drill')
  assert.match(workflow, /verify-deploy-runtime\.sh/)
  assert.match(workflow, /deploy-drill-logs/)
  assert.doesNotMatch(workflow, /secrets\./)
})

test('drill używa deploy.sh, rollback.sh, smoke.sh i lokalnego rejestru', () => {
  for (const skrypt of ['deploy.sh', 'rollback.sh', 'smoke.sh']) {
    assert.match(drill, new RegExp(skrypt.replace('.', '\\.')))
  }
  assert.match(drill, /registry:2\.8\.3/)
  assert.match(drill, /docker-compose\.drill\.yml/)
  assert.match(drill, /IMAGE_WAIT_SECONDS=120/)
  assert.match(drill, /DRILL_PB_DATA_DIR/)
})

test('nakładka drill jest odizolowana od stagingu', () => {
  assert.match(drillCompose, /^name: ordynariat-drill/m)
  assert.match(drillCompose, /18081:80/)
  assert.match(drillCompose, /18091:8090/)
  assert.match(drillCompose, /SEED_ON_START: 'false'/)
  assert.match(drillCompose, /DRILL_PB_DATA_DIR/)
  assert.match(drillCompose, /push-worker:\n\s+profiles: \['drill-disabled'\]/)
})

test('skrypty drill są w repo i mają shebang bash', () => {
  assert.ok(existsSync(join(ROOT, 'infra', 'scripts', 'verify-deploy-runtime.sh')))
  assert.ok(existsSync(join(ROOT, 'infra', 'docker', 'docker-compose.drill.yml')))
  assert.match(drill, /^#!\/usr\/bin\/env bash/m)
})

test('entrypoint importuje treści przed docelowym exec serve', () => {
  const lines = apiEntrypoint.split('\n')
  const importLine = lines.findIndex((line) => line.includes('content/import.mjs'))
  const execLine = lines.findIndex((line) => /^exec\s+\$PB_BIN/.test(line))
  assert.notEqual(importLine, -1, 'entrypoint nie uruchamia content/import.mjs')
  assert.notEqual(execLine, -1, 'brak docelowego exec serve')
  assert.ok(importLine < execLine, 'import treści musi poprzedzać docelowy serve')
  assert.match(apiEntrypoint, /node \/app\/apps\/api\/content\/import\.mjs/)
})

test('import treści działa także bez SEED_ON_START', () => {
  const lines = apiEntrypoint.split('\n')
  const block = seedOnStartBlock(lines)
  const importLines = lines.flatMap((line, index) => (line.includes('content/import.mjs') ? [index] : []))
  assert.ok(importLines.length > 0, 'brak importu treści w entrypoincie')
  for (const index of importLines) {
    assert.ok(
      index < block.start || index > block.end,
      'import treści nie może być wewnątrz bloku SEED_ON_START',
    )
  }
})

test('obraz API zawiera importer i wygenerowany katalog, bez źródłowych .md', () => {
  assert.match(apiDockerfile, /apps\/api\/content\/import\.mjs/)
  assert.match(apiDockerfile, /apps\/api\/content\/catalog\.json/)
  assert.match(apiDockerfile, /apps\/api\/content\/catalog\.generated\.json/)
  assert.match(apiDockerfile, /apps\/api\/content\/validate\.mjs/)
  assert.match(apiDockerfile, /\/app\/apps\/api\/content\//)
  assert.doesNotMatch(apiDockerfile, /apps\/api\/content\/source/)
  assert.doesNotMatch(apiDockerfile, /content\/[^\s]*\.md/)
  assert.doesNotMatch(apiDockerfile, /COPY\s+apps\/api\/content\s+\/app/)
})

test('package.json udostępnia content:build', () => {
  assert.equal(rootPackage.scripts['content:build'], 'node scripts/content-build.mjs')
})

test('workflow deploy przekazuje SMOKE_AUTH na staging przez stdin, nigdy w poleceniu SSH', () => {
  const yaml = YAML.parse(read('.github', 'workflows', 'deploy.yml'))
  const steps = yaml.jobs.deploy.steps
  const step = (name) => {
    const found = steps.find((item) => item.name === name)
    assert.ok(found, `brak kroku ${name}`)
    return found
  }
  for (const name of ['Deploy na staging (SSH)', 'Rollback na stagingu (SSH)']) {
    const { env, run } = step(name)
    assert.equal(env.SMOKE_AUTH, '${{ secrets.STAGING_SMOKE_AUTH }}', `${name}: env.SMOKE_AUTH`)
    assert.match(
      run,
      /printf '%s\\n%s\\n%s\\n' "\$DEPLOY_TAG" "\$BASE_URL" "\$\{SMOKE_AUTH:-\}" \| ssh/,
      name,
    )
    assert.match(run, /'[^']*IFS= read -r SMOKE_AUTH[^']*'/, name)
    assert.match(run, /'[^']*export TAG BASE_URL SMOKE_AUTH[^']*'/, name)
    assert.doesNotMatch(
      run,
      /secrets\.STAGING_SMOKE_AUTH/,
      `${name}: sekret nie może być interpolowany do run`,
    )
  }
  for (const name of ['Deploy na produkcję (SSH)', 'Rollback na produkcji (SSH)']) {
    const { env, run } = step(name)
    assert.equal(env.SMOKE_AUTH, undefined, `${name}: env.SMOKE_AUTH`)
    assert.doesNotMatch(run, /STAGING_SMOKE_AUTH|SMOKE_AUTH/, name)
  }
})
