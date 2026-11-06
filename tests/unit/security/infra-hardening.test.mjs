// Statyczne kontrole konfiguracji wdrożenia (ADR-0030).
// Nie uruchamiają Dockera - pilnują, żeby krytyczne ustawienia nie zniknęły
// z Caddy, compose, entrypointu i workera push przy kolejnych zmianach.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const read = (path) => readFileSync(join(ROOT, path), 'utf8')

test('Caddy blokuje wewnętrzne endpointy PocketBase i nadpisuje adres klienta', () => {
  const caddy = read('infra/caddy/Caddyfile')
  assert.match(caddy, /handle \/api\/collections\/_superusers\*/)
  assert.match(caddy, /handle \/api\/settings\*/)
  assert.match(caddy, /handle \/api\/backups\*/)
  assert.match(caddy, /header_up X-Forwarded-For \{remote_host\}/)
  const hsts = caddy.split(/\r?\n/).find((line) => line.includes('Strict-Transport-Security'))
  assert.ok(hsts)
  // R-06 + tests/e2e/security-headers.spec.ts wymagają includeSubDomains;
  // preload celowo wyłączony, żeby decyzja pozostała odwracalna.
  assert.match(hsts, /includeSubDomains/)
  assert.doesNotMatch(hsts, /preload/)
})

test('compose przekazuje sole, nadawcę poczty i przełączniki retencji/demo', () => {
  const compose = read('infra/docker/docker-compose.yml')
  for (const name of [
    'CONSENT_IP_PEPPER',
    'OTP_IP_SALT',
    'CONSENT_VERSION',
    'MAIL_FROM',
    'MAIL_FROM_NAME',
    'RETENTION_EXECUTE',
    'RETENTION_REPORT_TO',
    'DEMO_LOGIN_ENABLED',
    'OTP_TEST_ENDPOINT_ENABLED',
  ]) {
    assert.match(compose, new RegExp(`${name}:`), `compose bez ${name}`)
  }
})

test('entrypoint odrzuca deweloperskie sekrety w produkcji', () => {
  const entrypoint = read('apps/api/docker-entrypoint.sh')
  assert.match(entrypoint, /APP_ENV_NORM/)
  assert.match(entrypoint, /PB_ENCRYPTION_KEY/)
  assert.match(entrypoint, /CONSENT_IP_PEPPER/)
  assert.match(entrypoint, /OTP_IP_SALT/)
  assert.match(entrypoint, /MAIL_FROM/)
  assert.match(entrypoint, /zmien-mnie/)
  assert.match(entrypoint, /example\.com/)
})

test('entrypoint wymaga APP_ENV=production w profilu produkcyjnym (S-01)', () => {
  const entrypoint = read('apps/api/docker-entrypoint.sh')
  assert.match(entrypoint, /DEPLOY_PROFILE_NORM/)
  assert.match(entrypoint, /DEPLOY_PROFILE_NORM" = "production"/)
  assert.match(entrypoint, /APP_ENV_NORM" != "production"[\s\S]*?exit 1/)
})

test('migracja włącza trustedProxy dla X-Forwarded-For', () => {
  const migration = read('apps/api/migrations/1751002200_security_hardening.js')
  assert.match(migration, /trustedProxy/)
  assert.match(migration, /X-Forwarded-For/)
  assert.match(migration, /useLeftmostIP: false/)
})

test('push-worker loguje się tylko jako superuser i sprawdza ważność tokenu', () => {
  const worker = read('apps/push-worker/src/index.mjs')
  assert.match(worker, /_superusers/)
  assert.match(worker, /authStore\.isValid/)
  assert.match(worker, /authenticate\(true\)/)
  assert.doesNotMatch(worker, /collection\('users'\)\.authWithPassword/)
})

test('users-guard odrzuca verified/email na podstawie treści żądania', () => {
  const guard = read('apps/api/hooks/users-guard.pb.js')
  assert.match(guard, /sent\('email'\) \|\| sent\('verified'\)/)
  assert.match(guard, /onRecordDeleteRequest/)
})
