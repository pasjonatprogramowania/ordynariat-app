// Testy konfiguracji CI (D-06, D-05, D-07, D-09): struktura .github/workflows/ci.yml.
// Plik ci.yml tworzy inny agent równolegle — ten test go tylko sprawdza.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const CI_PATH = join(ROOT, '.github', 'workflows', 'ci.yml')

// Oczekiwane joby: D-06 (lint, typecheck, test, build, docker),
// D-05 (lighthouse), D-07 (integration, e2e), D-09 (commits), A-16 (android-build).
const OCZEKIWANE_JABY = [
  'docs',
  'api-docs',
  'lint',
  'typecheck',
  'test',
  'quality',
  'build',
  'android-build',
  'docker',
  'integration',
  'e2e',
  'lighthouse',
  'commits',
]

function wczytajCi() {
  const tekst = readFileSync(CI_PATH, 'utf8')
  return { tekst, ci: YAML.parse(tekst) }
}

function krokiJaba(job) {
  return job?.steps ?? []
}

function tekstKrokow(job) {
  return krokiJaba(job)
    .map((s) => `${s.name ?? ''}\n${s.run ?? ''}`)
    .join('\n')
}

test('ci.yml jest poprawnym YAML-em z sekcją jobs', () => {
  const { ci } = wczytajCi()
  assert.ok(ci && typeof ci === 'object', 'ci.yml ma być mapą YAML')
  assert.ok(ci.jobs && typeof ci.jobs === 'object', 'ci.yml ma mieć sekcję jobs')
})

test('joby to dokładnie: lint, typecheck, test, build, android-build, docker, integration, e2e, lighthouse, commits', () => {
  const { ci } = wczytajCi()
  assert.deepEqual(Object.keys(ci.jobs).sort(), [...OCZEKIWANE_JABY].sort())
})

test('każdy job ma timeout-minutes (liczbę większą od 0)', () => {
  const { ci } = wczytajCi()
  for (const nazwa of OCZEKIWANE_JABY) {
    const limit = ci.jobs[nazwa]?.['timeout-minutes']
    assert.equal(typeof limit, 'number', `job ${nazwa} ma mieć timeout-minutes jako liczbę`)
    assert.ok(limit > 0, `job ${nazwa} ma mieć timeout-minutes > 0`)
  }
})

test('wyzwalacze on zawierają pull_request i push', () => {
  const { ci } = wczytajCi()
  const on = ci.true ?? ci.on
  const klucze = Array.isArray(on) ? on : Object.keys(on ?? {})
  assert.ok(klucze.includes('pull_request'), 'on ma zawierać pull_request')
  assert.ok(klucze.includes('push'), 'on ma zawierać push')
})

test('concurrency anuluje poprzednie przebiegi (cancel-in-progress: true)', () => {
  const { ci } = wczytajCi()
  assert.equal(ci.concurrency?.['cancel-in-progress'], true)
})

test('job build zależy od lint i typecheck', () => {
  const { ci } = wczytajCi()
  const needs = [ci.jobs.build?.needs ?? []].flat()
  assert.ok(needs.includes('lint'), 'build needs ma zawierać lint')
  assert.ok(needs.includes('typecheck'), 'build needs ma zawierać typecheck')
})

test('job docker zależy od build', () => {
  const { ci } = wczytajCi()
  const needs = [ci.jobs.docker?.needs ?? []].flat()
  assert.ok(needs.includes('build'), 'docker needs ma zawierać build')
})

test('job lighthouse zależy od build', () => {
  const { ci } = wczytajCi()
  const needs = [ci.jobs.lighthouse?.needs ?? []].flat()
  assert.ok(needs.includes('build'), 'lighthouse needs ma zawierać build')
})

test('job e2e zależy od build', () => {
  const { ci } = wczytajCi()
  const needs = [ci.jobs.e2e?.needs ?? []].flat()
  assert.ok(needs.includes('build'), 'e2e needs ma zawierać build')
})

test('job e2e włącza demo-login i failuje przy pominięciu wymaganego scenariusza (#395)', () => {
  const { ci } = wczytajCi()
  const job = ci.jobs.e2e
  assert.equal(job?.env?.DEMO_LOGIN_ENABLED, 'true', 'e2e ma ustawiać DEMO_LOGIN_ENABLED=true')
  const steps = krokiJaba(job)
  const runIndex = steps.findIndex((s) => /npx playwright test --project=chromium/.test(String(s.run ?? '')))
  const gateIndex = steps.findIndex((s) => /check-e2e-required\.mjs/.test(String(s.run ?? '')))
  assert.ok(runIndex >= 0, 'brak kroku Testy E2E (Chromium)')
  assert.ok(gateIndex > runIndex, 'bramka check-e2e-required.mjs musi być po przebiegu Chromium')
})

test('job lint uruchamia npm run lint', () => {
  const { ci } = wczytajCi()
  assert.match(tekstKrokow(ci.jobs.lint), /npm run lint/)
})

test('job typecheck uruchamia npm run typecheck', () => {
  const { ci } = wczytajCi()
  assert.match(tekstKrokow(ci.jobs.typecheck), /npm run typecheck/)
})

test('job test uruchamia npm run test', () => {
  const { ci } = wczytajCi()
  assert.match(tekstKrokow(ci.jobs.test), /npm run test/)
})

test('job build uruchamia npm run build', () => {
  const { ci } = wczytajCi()
  assert.match(tekstKrokow(ci.jobs.build), /npm run build/)
})

test('android-build buduje www bez Gradle, sprawdza artefakt i jest oznaczony [LEGACY] (A-16)', () => {
  const { ci } = wczytajCi()
  const job = ci.jobs['android-build']
  assert.match(String(job?.name ?? ''), /\[LEGACY\]/, 'job android-build musi być oznaczony jako [LEGACY]')
  const tekst = tekstKrokow(job)
  assert.match(tekst, /mobile:artifact/)
  assert.match(tekst, /check-mobile-artifact\.mjs/)
  assert.match(tekst, /check-ports\.mjs/)
  assert.doesNotMatch(tekst, /mobile:build|gradle|build:android/i)
})

test('android-emulator jest oznaczony [LEGACY], manualny bez nightly i zachowuje kod emulatora (A-16)', () => {
  const emulator = YAML.parse(
    readFileSync(join(ROOT, '.github', 'workflows', 'android-emulator.yml'), 'utf8'),
  )
  assert.match(
    String(emulator.name ?? ''),
    /\[LEGACY\]/,
    'workflow android-emulator musi być oznaczony jako [LEGACY]',
  )
  assert.match(
    String(emulator.jobs?.['android-emulator']?.name ?? ''),
    /\[LEGACY\]/,
    'job android-emulator musi być oznaczony jako [LEGACY]',
  )
  const on = emulator.true ?? emulator.on
  assert.ok(!on.schedule, 'workflow [LEGACY] nie może mieć aktywnego harmonogramu nightly')
  assert.ok('workflow_dispatch' in on, 'brak uruchomienia manualnego')
  assert.ok(!on.pull_request, 'emulator nie może blokować PR')

  const kroki = emulator.jobs['android-emulator']?.steps ?? []
  const akcja = kroki.find((krok) => String(krok.uses ?? '').includes('android-emulator-runner'))
  assert.ok(akcja, 'brak akcji reactivecircus/android-emulator-runner')
  assert.match(
    akcja.uses,
    /^reactivecircus\/android-emulator-runner@[0-9a-f]{40}$/,
    'akcja emulatora musi być przypięta do SHA',
  )
})

test('android-release w release.yml jest oznaczony [LEGACY] przy zachowaniu joba', () => {
  const release = YAML.parse(readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8'))
  const job = release.jobs?.['android-release']
  assert.ok(job, 'brak joba android-release (kod legacy ma pozostać zachowany)')
  assert.match(String(job.name ?? ''), /\[LEGACY\]/, 'job android-release musi być oznaczony jako [LEGACY]')
})

test('publikowane są artefakty dist-web i dist-admin', () => {
  const { tekst } = wczytajCi()
  assert.match(tekst, /dist-web/, 'brak artefaktu dist-web')
  assert.match(tekst, /dist-admin/, 'brak artefaktu dist-admin')
})

test('brak sekretów poza GITHUB_TOKEN (ten test dotyczy tylko ci.yml)', () => {
  const { tekst } = wczytajCi()
  const uzycia = [...tekst.matchAll(/\$\{\{\s*secrets\.([A-Za-z0-9_]+)/g)].map((m) => m[1])
  const niedozwolone = [...new Set(uzycia)].filter((nazwa) => nazwa !== 'GITHUB_TOKEN')
  assert.deepEqual(niedozwolone, [], `niedozwolone sekrety w ci.yml: ${niedozwolone.join(', ')}`)
})

test('job build uruchamia bramkę PWA (check:pwa) po npm run build (#398)', () => {
  const { ci } = wczytajCi()
  const steps = krokiJaba(ci.jobs.build)
  const buildIndex = steps.findIndex((s) => String(s.run ?? '').trim() === 'npm run build')
  const pwaIndex = steps.findIndex((s) => /check:pwa|check-pwa-build\.mjs/.test(String(s.run ?? '')))
  assert.ok(buildIndex >= 0, 'brak kroku npm run build w job build')
  assert.ok(pwaIndex > buildIndex, 'brak bramki PWA (check:pwa) po kroku npm run build (#398)')
  const pwaStep = steps[pwaIndex]
  assert.equal(pwaStep['continue-on-error'], undefined, 'bramka PWA nie może być nieblokująca (#398)')
  assert.equal(pwaStep.if, undefined, 'bramka PWA nie może mieć warunku if (#398)')
})

test('bramka migracji (job quality) instaluje PocketBase w $RUNNER_TEMP, nie w /tmp (#504)', () => {
  const { ci } = wczytajCi()
  const step = krokiJaba(ci.jobs.quality).find((s) => /PocketBase/.test(String(s.name ?? '')))
  assert.ok(step, 'brak kroku instalacji PocketBase w job quality')
  const script = String(step.run ?? '')
  // PocketBase uruchomiony z os.TempDir() włącza tryb dev (logi SQL ~1 MB na run).
  assert.doesNotMatch(script, /\/tmp\b/, 'bramka migracji nie może instalować PocketBase w /tmp')
  assert.match(script, /PB_BIN=\$RUNNER_TEMP\/pb\/pocketbase/)
})

test('bramka migracji (job quality): PB_BIN trafia do GITHUB_ENV przed krokiem check-migrations (#504)', () => {
  const { ci } = wczytajCi()
  const steps = krokiJaba(ci.jobs.quality)
  const installIndex = steps.findIndex((s) => /PocketBase/.test(String(s.name ?? '')))
  const migrationIndex = steps.findIndex((s) => /check-migrations\.mjs/.test(String(s.run ?? '')))
  assert.ok(installIndex >= 0, 'brak kroku instalacji PocketBase w job quality')
  assert.ok(migrationIndex > installIndex, 'check-migrations.mjs musi być po instalacji PocketBase')
  assert.match(
    String(steps[installIndex].run ?? ''),
    /PB_BIN=.*>>\s*"?\$GITHUB_ENV"?/,
    'PB_BIN nie trafia do GITHUB_ENV, więc krok migracji użyje pocketbase.exe',
  )
})
