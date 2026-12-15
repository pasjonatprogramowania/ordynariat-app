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
    'DEMO_LOGIN_ENABLED',
    'OTP_TEST_ENDPOINT_ENABLED',
  ]) {
    assert.match(compose, new RegExp(`${name}:`), `compose bez ${name}`)
  }
  // ADR-0085: czystka bez raportu i bez karencji.
  for (const name of ['RETENTION_REPORT_TO', 'RETENTION_GRACE_DAYS']) {
    assert.doesNotMatch(compose, new RegExp(`${name}:`), `compose nadal przekazuje ${name}`)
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

test('push-worker loguje się do dedykowanej kolekcji push_worker, nie jako superuser', () => {
  const worker = read('apps/push-worker/src/index.mjs')
  assert.match(worker, /collection\('push_worker'\)\.authWithPassword/)
  assert.doesNotMatch(worker, /_superusers/)
  assert.match(worker, /authStore\.isValid/)
  assert.match(worker, /authenticate\(true\)/)
})

test('staging nie publikuje API na 8091', () => {
  const staging = read('infra/docker/docker-compose.staging.yml')
  assert.doesNotMatch(staging, /8091:8090/)
})

test('push-worker jest publikowany i nie jest budowany na produkcji', () => {
  const release = read('.github/workflows/release.yml')
  assert.match(release, /name: push-worker/)
  assert.match(release, /ordynariat-push-worker/)

  const compose = read('infra/docker/docker-compose.yml')
  assert.match(compose, /ordynariat-push-worker:\$\{IMAGE_TAG/)
  assert.doesNotMatch(compose, /push-worker:\s*\n\s+build:/)

  const dockerfile = read('apps/push-worker/Dockerfile')
  assert.match(dockerfile, /FROM node:22-alpine@sha256:[0-9a-f]{64}/)
  assert.match(dockerfile, /npm ci --omit=dev/)
})

test('media-worker loguje się kontem media_worker, ponawia login i nie jest superuserem', () => {
  const worker = read('apps/media-worker/src/worker.mjs')
  const index = read('apps/media-worker/src/index.mjs')
  assert.match(worker, /auth-with-password/)
  assert.match(worker, /media_worker/)
  assert.doesNotMatch(worker, /_superusers/)
  assert.match(index, /isAuthError/)
  assert.match(index, /client\.login\(email, password\)/)
})

test('media-worker jest publikowany i nie jest budowany na produkcji', () => {
  const release = read('.github/workflows/release.yml')
  assert.match(release, /name: media-worker/)
  assert.match(release, /ordynariat-media-worker/)

  const compose = read('infra/docker/docker-compose.yml')
  assert.match(compose, /ordynariat-media-worker:\$\{IMAGE_TAG/)
  assert.doesNotMatch(compose, /media-worker:\s*\n\s+build:/)

  const dockerfile = read('apps/media-worker/Dockerfile')
  assert.match(dockerfile, /FROM node:22-alpine@sha256:[0-9a-f]{64}/)
  // Proces z dostępem do oryginałów nie działa jako root.
  assert.match(dockerfile, /USER node/)
  // Obraz publikuje binaria GPLv3 - nota licencyjna musi być w środku (ADR-0069).
  assert.match(dockerfile, /COPY THIRD_PARTY_NOTICES\.md/)
  assert.match(read('apps/media-worker/THIRD_PARTY_NOTICES.md'), /GPL-3\.0-or-later/)
})

test('restore.sh obsługuje nazwany wolumen i właściciela 1000:1000', () => {
  const restore = read('infra/scripts/restore.sh')
  assert.match(restore, /--volume/)
  assert.match(restore, /docker run --rm -i -v "\$VOLUME:\/data"/)
  assert.match(restore, /chown -R 1000:1000/)
  assert.match(restore, /docker stop/)
})

test('backup.sh liczy ścieżkę klucza od repo i wymusza szyfrowanie w produkcji', () => {
  const backup = read('infra/scripts/backup.sh')
  assert.match(backup, /APP_ENV_NORM.*production/s)
  assert.match(backup, /RECIPIENT_FILE="\$REPO_ROOT\/\$RECIPIENT_FILE"/)
  assert.match(backup, /offsite-requires-encryption/)
  const deploy = read('infra/scripts/deploy.sh')
  assert.match(deploy, /--require-encryption/)
})

test('users-guard odrzuca verified/email na podstawie treści żądania', () => {
  const guard = read('apps/api/hooks/users-guard.pb.js')
  assert.match(guard, /sent\('email'\) \|\| sent\('verified'\)/)
  assert.match(guard, /onRecordDeleteRequest/)
})
