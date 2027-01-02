// Testy łańcucha dostaw i bramek release (S-10, PR-14).
// Sprawdzają kontrakty workflow i skryptów, nie uruchamiają Docker/SSH.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import { bashRunner, runBash, runBashCommand, toBashPath } from '../../integration/_bash.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')

const deployYml = read('.github', 'workflows', 'deploy.yml')
const releaseYml = read('.github', 'workflows', 'release.yml')
const securityYml = read('.github', 'workflows', 'security.yml')
const ciYml = read('.github', 'workflows', 'ci.yml')
const deploy = read('infra', 'scripts', 'deploy.sh')
const rollback = read('infra', 'scripts', 'rollback.sh')
const smoke = read('infra', 'scripts', 'smoke.sh')

const deployConfig = YAML.parse(deployYml)
const releaseConfig = YAML.parse(releaseYml)
const securityConfig = YAML.parse(securityYml)
const ciConfig = YAML.parse(ciYml)

const stepText = (job) => (job?.steps ?? []).map((step) => `${step.name ?? ''}\n${step.run ?? ''}`).join('\n')
const workflowFiles = [
  ...readdirSync(join(ROOT, '.github', 'workflows'))
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .map((name) => join('.github', 'workflows', name)),
  join('.github', 'actions', 'setup', 'action.yml'),
]

test('wszystkie workflow i akcje są poprawnym YAML-em', () => {
  for (const file of workflowFiles) {
    const parsed = YAML.parse(readFileSync(join(ROOT, file), 'utf8'))
    assert.ok(parsed && typeof parsed === 'object', `${file} ma być mapą YAML`)
  }
})

test('każda akcja zewnętrzna jest pinowana do SHA (S-10)', () => {
  for (const file of workflowFiles) {
    const text = readFileSync(join(ROOT, file), 'utf8')
    for (const match of text.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)) {
      const uses = match[1]
      if (uses.startsWith('./') || uses.startsWith('docker://')) continue
      assert.match(uses, /@[0-9a-f]{40}$/, `${file}: akcja ${uses} nie jest przypięta do SHA`)
    }
  }
})

test('deploy.yml: bramka, concurrency, environment i powiadomienie', () => {
  assert.ok(deployConfig.jobs.gate, 'brak joba gate')
  assert.deepEqual([deployConfig.jobs.deploy.needs].flat(), ['gate'])
  assert.ok(deployConfig.jobs.notify, 'brak joba notify')
  assert.equal(deployConfig.concurrency?.['cancel-in-progress'], false)
  assert.match(String(deployConfig.jobs.deploy.environment), /inputs\.environment/)
  assert.match(stepText(deployConfig.jobs.gate), /actions\/workflows\/ci\.yml\/runs/)
  assert.match(stepText(deployConfig.jobs.gate), /actions\/workflows\/release\.yml\/runs/)
  const gateText = stepText(deployConfig.jobs.gate)
  assert.ok(gateText.includes('v[0-9]+\\.[0-9]+\\.[0-9]+'), 'brak walidacji tagu regexem semver')
  assert.match(stepText(deployConfig.jobs.notify), /DEPLOY_NOTIFY_WEBHOOK|webhook/i)
})

test('deploy.yml: żaden run nie interpoluje wejść użytkownika (S-10)', () => {
  for (const jobName of ['gate', 'deploy', 'notify']) {
    for (const step of deployConfig.jobs[jobName]?.steps ?? []) {
      assert.doesNotMatch(
        step.run ?? '',
        /\$\{\{\s*(?:inputs|github\.ref_name|github\.event)/,
        `job ${jobName}, krok "${step.name}": interpolacja wyrażenia do skryptu`,
      )
    }
  }
})

test('deploy.yml: tag i BASE_URL idą przez env/stdin, nie przez treść SSH', () => {
  const steps = deployConfig.jobs.deploy.steps
  const deployProd = steps.find((step) => step.name === 'Deploy na produkcję (SSH)')
  const rollbackProd = steps.find((step) => step.name === 'Rollback na produkcji (SSH)')
  assert.ok(deployProd && rollbackProd)
  assert.equal(deployProd.env.DEPLOY_TAG, '${{ needs.gate.outputs.tag }}')
  assert.equal(rollbackProd.env.DEPLOY_TAG, '${{ needs.gate.outputs.tag }}')
  for (const step of [deployProd, rollbackProd]) {
    assert.match(step.run, /read -r TAG/)
    assert.match(step.run, /export TAG/)
    assert.doesNotMatch(step.run, /\$\{\{\s*needs\.gate\.outputs\.tag/)
  }
})

test('release.yml: build lokalny -> Trivy -> push, tagi wersji niezmienne', () => {
  const build = releaseConfig.jobs['build-and-push'].steps
  const buildIndex = build.findIndex((step) => step.name === 'Budowa lokalna (bez pushu)')
  const scanIndex = build.findIndex((step) => step.name === 'Skan Trivy (przed push)')
  const pushIndex = build.findIndex((step) => step.name === 'Push po skanie')
  assert.ok(buildIndex !== -1 && scanIndex !== -1 && pushIndex !== -1)
  assert.ok(buildIndex < scanIndex && scanIndex < pushIndex, 'kolejność musi być build < skan < push')
  assert.equal(build[buildIndex].with.push, false)
  assert.equal(build[buildIndex].with.load, true)
  assert.match(String(build[scanIndex].with['image-ref']), /steps\.build\.outputs\.imageid/)
  assert.match(stepText(releaseConfig.jobs['build-and-push']), /docker manifest inspect/)
  assert.match(stepText(releaseConfig.jobs['build-and-push']), /niezmienne/)
})

test('release.yml: wymaga VITE_PB_URL i nie używa placeholdera', () => {
  const steps = releaseConfig.jobs['build-and-push'].steps
  const guardIndex = steps.findIndex((step) => step.name === 'Wymagaj VITE_PB_URL')
  const buildIndex = steps.findIndex((step) => step.name === 'Budowa lokalna (bez pushu)')
  assert.ok(
    guardIndex !== -1 && buildIndex !== -1 && guardIndex < buildIndex,
    'walidacja VITE_PB_URL musi poprzedzać build',
  )
  const guard = steps[guardIndex]
  assert.match(guard.env.VITE_PB_URL, /vars\.VITE_PB_URL/)
  assert.match(guard.run, /-z "\$\{VITE_PB_URL\/\/\[\[:space:\]\]\/\}"/)
  assert.match(guard.run, /set -euo pipefail/)
  const build = steps[buildIndex]
  assert.match(build.with['build-args'], /VITE_PB_URL=.*vars\.VITE_PB_URL/)
  assert.doesNotMatch(releaseYml, /example\.org/)
})

test('release.yml: Trivy w tej samej wersji SHA co security.yml', () => {
  const trivy = (steps) =>
    steps.find((step) => String(step.uses ?? '').startsWith('aquasecurity/trivy-action@'))?.uses
  const releaseTrivy = trivy(releaseConfig.jobs['build-and-push'].steps)
  const securityTrivy = trivy(securityConfig.jobs.images.steps)
  assert.match(releaseTrivy, /@[0-9a-f]{40}/)
  assert.equal(releaseTrivy, securityTrivy, 'wersje Trivy muszą być identyczne')
})

test('security.yml: macierz obejmuje realne obrazy bazowe z Dockerfile', () => {
  const images = securityConfig.jobs.images.strategy.matrix.image
  assert.ok(images.some((image) => image.startsWith('alpine:3.24@sha256:')))
  // node:24-alpine (ADR-0065) skanujemy jako
  // stage `node-base` z npm 11 (ADR-0058), a nie jako surowy obraz upstream.
  assert.ok(!images.some((image) => image.startsWith('node:')))
  const node = securityConfig.jobs['node-build']
  assert.ok(node, 'brak joba node-build w security.yml')
  assert.match(stepText(node), /--target node-base/)
  assert.match(stepText(node), /ordynariat-node-base:ci/)
  // nginx jest łatany lokalnie po CVE-2026-111497 i skanowany jako stage
  // `nginx-base` (ADR-0043), a nie jako surowy obraz upstream.
  const nginx = securityConfig.jobs['nginx-runtime']
  assert.ok(nginx, 'brak joba nginx-runtime w security.yml')
  assert.match(stepText(nginx), /--target nginx-base/)
  assert.match(stepText(nginx), /ordynariat-nginx-base:ci/)
})

test('security.yml: buduje i skanuje obrazy, które trafiają na serwer (ADR-0166)', () => {
  const job = securityConfig.jobs['runtime-images']
  assert.ok(job, 'brak joba runtime-images w security.yml')
  const byName = Object.fromEntries(job.strategy.matrix.include.map((entry) => [entry.name, entry]))
  // Ten sam kontekst i Dockerfile co w wydaniu, inaczej skanujemy inny obraz.
  const release = releaseConfig.jobs['build-and-push'].strategy.matrix.include
  for (const name of ['api', 'push-worker', 'media-worker']) {
    const { context, dockerfile } = release.find((entry) => entry.name === name)
    assert.deepEqual(byName[name], { name, context, dockerfile })
  }
  assert.match(stepText(job), /CRITICAL/)
  const images = securityConfig.jobs.images.strategy.matrix.image
  assert.ok(images.some((image) => image.startsWith('libretime/icecast:')))
})

test('dependabot.yml pilnuje obrazów bazowych każdego Dockerfile (ADR-0166)', () => {
  const directories = YAML.parse(read('.github', 'dependabot.yml'))
    .updates.filter((entry) => entry['package-ecosystem'] === 'docker')
    .flatMap((entry) => entry.directories ?? [entry.directory])
  for (const directory of ['/apps/api', '/apps/media-worker', '/apps/push-worker', '/infra/docker']) {
    assert.ok(directories.includes(directory), `Dependabot pomija ${directory}`)
  }
})

test('smoke.sh: domyślnie read-only, OTP tylko za flagą (PR-14)', () => {
  assert.match(smoke, /SMOKE_OTP="\$\{SMOKE_OTP:-0\}"/)
  assert.match(smoke, /if \[ "\$SMOKE_OTP" = "1" \]; then/)
  assert.match(smoke, /SKIP: POST request-otp/)
  assert.doesNotMatch(smoke, /^OTP_RESPONSE=/m, 'OTP nie może być poza blokiem SMOKE_OTP')
})

test('deploy.sh i rollback.sh: wspólna walidacja tagu i wspólny rollback', () => {
  for (const script of [deploy, rollback]) {
    assert.match(script, /lib\/image-tag\.sh/)
    assert.match(script, /valid_image_tag/)
    assert.match(script, /set_image_tag_in_file/)
    assert.doesNotMatch(script, /sed -E "s\|\^IMAGE_TAG/)
  }
  assert.match(deploy, /rollback\.sh" "\$PREV_TAG"/)
  assert.match(deploy, /SMOKE_OTP=1/)
  assert.match(rollback, /SMOKE_OTP=1/)
  assert.ok(
    deploy.indexOf('valid_image_tag "$NEW_TAG"') < deploy.indexOf('PREV_TAG='),
    'walidacja tagu musi poprzedzać czytanie .env',
  )
  assert.ok(
    rollback.indexOf('valid_image_tag "$TARGET_TAG"') < rollback.indexOf('CURRENT_TAG='),
    'walidacja tagu musi poprzedzać czytanie .env',
  )
})

test('walidacja tagu odrzuca wstrzyknięcie powłoki', (t) => {
  if (!bashRunner()) return t.skip('brak bash/WSL — test walidacji pominięty')
  const lib = toBashPath(join(ROOT, 'infra', 'scripts', 'lib', 'image-tag.sh'))
  const command = [
    'set -euo pipefail',
    `source '${lib}'`,
    'valid_image_tag v1.2.3',
    'valid_image_tag v1.2.3-rc.1',
    'valid_image_tag sha-abcdef1',
    `! valid_image_tag "v1.2.3'; echo pwned"`,
    `! valid_image_tag 'v1.2.3; id'`,
    `! valid_image_tag 'v1.2.3|x'`,
    `! valid_image_tag 'v1.2.3&x'`,
    `! valid_image_tag 'v1.2.3$(id)'`,
    'echo OK',
  ].join('; ')
  const result = runBashCommand(command)
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`)
  assert.match(result.stdout, /OK/)
})

test('deploy.sh i rollback.sh odrzucają złośliwy tag przed czytaniem .env', (t) => {
  if (!bashRunner()) return t.skip('brak bash/WSL — test skryptów pominięty')
  for (const [script, tag] of [
    ['deploy.sh', "v1.2.3'; echo pwned"],
    ['deploy.sh', 'v1.2.3; id'],
    ['rollback.sh', 'v1.2.3|id'],
    ['rollback.sh', 'v1.2.3&id'],
  ]) {
    const result = runBash(join(ROOT, 'infra', 'scripts', script), [tag])
    assert.equal(result.status, 1, `${script} przyjął tag ${tag}`)
    assert.match(result.stderr, /niepoprawny tag/, `${script}: ${result.stderr}`)
    const output = `${result.stdout}${result.stderr}`
    assert.ok(
      !output.split('\n').some((line) => line.trim() === 'pwned'),
      'polecenie z tagu zostało wykonane',
    )
    assert.doesNotMatch(output, /uid=\d+/)
  }
})

test('ci.yml: testy DR (backup, restore, monitoring) są w CI', () => {
  const text = stepText(ciConfig.jobs['integration-shards'])
  assert.match(text, /tests\/integration\/backup\.test\.mjs/)
  assert.match(text, /tests\/integration\/backup-encryption\.test\.mjs/)
  assert.match(text, /tests\/integration\/monitoring\.test\.mjs/)
})

test('dependabot.yml: prefiks z include: scope daje poprawny nagłówek commitlint', () => {
  // Dependabot dokleja zakres `(deps)` sam, gdy include: scope. Prefiks
  // `chore(deps)` dawał nagłówek `chore(deps)(deps): ...` odrzucany przez commitlint.
  const updates = YAML.parse(read('.github', 'dependabot.yml')).updates
  for (const update of updates) {
    const { prefix, include } = update['commit-message'] ?? {}
    if (include === 'scope') {
      assert.doesNotMatch(prefix, /\(/, `${update['package-ecosystem']} ${update.directory}: ${prefix}`)
    }
  }
})
