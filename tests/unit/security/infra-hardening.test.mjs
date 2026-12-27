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
  assert.match(caddy, /trusted_proxies static \{\$CADDY_TRUSTED_PROXIES:private_ranges\}/)
  assert.match(caddy, /trusted_proxies_strict/)
  assert.match(caddy, /client_ip_headers CF-Connecting-IP X-Forwarded-For/)
  assert.match(caddy, /header_up X-Forwarded-For \{client_ip\}/)
  assert.match(caddy, /header_up X-Real-IP \{client_ip\}/)
  assert.doesNotMatch(caddy, /header_up X-Forwarded-For \{remote_host\}/)
  assert.doesNotMatch(caddy, /header_up X-Real-IP \{remote_host\}/)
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

// S-12 (#290): obrazy bazowe przypięte digestem (tag dla czytelnika i Dependabota),
// kontenery bez nowych uprawnień i bez zbędnych capabilities.
test('każdy obraz bazowy w Dockerfile i compose jest przypięty digestem', () => {
  const dockerfiles = [
    'apps/api/Dockerfile',
    'apps/push-worker/Dockerfile',
    'apps/media-worker/Dockerfile',
    'infra/docker/web.Dockerfile',
    'infra/docker/admin.Dockerfile',
  ]
  for (const file of dockerfiles) {
    for (const line of read(file)
      .split(/\r?\n/)
      .filter((l) => /^FROM\s/.test(l))) {
      const image = line.split(/\s+/)[1]
      // Etap z tego samego pliku (FROM node-base AS build) nie jest obrazem z rejestru.
      if (!image.includes(':') && !image.includes('/')) continue
      assert.match(image, /^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/, `${file}: ${line}`)
    }
  }
  for (const file of ['infra/docker/docker-compose.yml', 'infra/docker/docker-compose.backup.yml']) {
    for (const match of read(file).matchAll(/^\s+image:\s*'?([^'\s]+)'?/gm)) {
      const image = match[1]
      // Obrazy aplikacji z własnego rejestru wdraża się tagiem wydania (images.md).
      if (image.includes('${IMAGE_TAG')) continue
      assert.match(image, /:[\w.-]+@sha256:[0-9a-f]{64}$/, `${file}: ${image}`)
    }
  }
})

test('kopia zapasowa używa wspieranej linii Alpine (jak API)', () => {
  const backup = read('infra/docker/docker-compose.backup.yml')
  assert.match(backup, /image: '?alpine:3\.24@sha256:/)
})

test('kontener backupu bez nowych uprawnień i ze zbędnymi capabilities usuniętymi', () => {
  const backup = read('infra/docker/docker-compose.backup.yml')
  assert.match(backup, /no-new-privileges:true/)
  assert.match(backup, /cap_drop:\s*\n\s+- ALL/)
  // Wyjątek od read_only: apk add i rsync na wolumenie hosta wymagają zapisu.
  assert.match(backup, /read_only/)
})

test('Trivy skanuje dokładne digesty Alpine i Caddy używane w wdrożeniu', () => {
  const workflow = read('.github/workflows/security.yml')
  for (const image of [
    'alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf',
    'caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0',
  ]) {
    assert.ok(workflow.includes(`- ${image}`), `Trivy nie skanuje ${image}`)
  }
})

test('usługi compose mają no-new-privileges i cap_drop ALL; Caddy tylko NET_BIND_SERVICE', () => {
  const compose = read('infra/docker/docker-compose.yml')
  const services = compose
    .split(/^volumes:/m)[0]
    .split(/^ {2}(?=[a-z-]+:\s*$)/m)
    .slice(1)
  const byName = Object.fromEntries(services.map((s) => [s.split(':')[0], s]))
  for (const name of ['api', 'web', 'admin', 'caddy', 'icecast', 'models', 'push-worker', 'media-worker']) {
    assert.ok(byName[name], `brak usługi ${name}`)
    assert.match(byName[name], /no-new-privileges:true/, `${name}: brak no-new-privileges`)
  }
  // `models` zapisuje do katalogu hosta jako root — bez CAP_DAC_OVERRIDE nie mógłby.
  for (const name of ['api', 'web', 'admin', 'caddy', 'icecast', 'push-worker', 'media-worker']) {
    assert.match(byName[name], /cap_drop:\s*\n\s+- ALL/, `${name}: brak cap_drop ALL`)
  }
  assert.match(byName.caddy, /cap_add:\s*\n\s+- NET_BIND_SERVICE/)
  // Statyczny nginx i workery nie zapisują poza /tmp.
  for (const name of ['web', 'admin', 'push-worker', 'media-worker']) {
    assert.match(byName[name], /read_only: true/, `${name}: brak read_only`)
  }
  for (const name of ['web', 'admin', 'push-worker']) {
    assert.match(byName[name], /tmpfs:\s*\n\s+- \/tmp/, `${name}: brak tmpfs /tmp`)
  }
  // media-worker trzyma nagrania do 200 MB w /tmp — tmpfs liczyłby się do
  // mem_limit 512m i kończył OOM-killem, więc /tmp to wolumen na dysku.
  assert.match(byName['media-worker'], /- media_work:\/tmp/, 'media-worker: /tmp nie jest wolumenem')
  assert.doesNotMatch(byName['media-worker'], /tmpfs:/, 'media-worker: tmpfs zamiast wolumenu')
})

test('Icecast transmisji mszy (ADR-0105): hasła tylko z env, bez nagrywania, Caddy wystawia tylko strumień', () => {
  const xml = read('infra/icecast/icecast.xml')
  assert.doesNotMatch(xml, /<dump-file>/, 'transmisja nie jest nagrywana')
  assert.match(xml, /<sources>1<\/sources>/, 'najwyżej jedna transmisja')
  assert.match(
    xml,
    /stream_auth" value="http:\/\/api:8090\/api\/ordynariat\/live-mass\/icecast\/source-auth"/,
  )
  assert.match(
    xml,
    /listener_add" value="http:\/\/api:8090\/api\/ordynariat\/live-mass\/icecast\/listener-auth"/,
  )
  assert.match(xml, /<accesslog>null<\/accesslog>/, 'dziennik dostępu z biletami nie jest zapisywany')
  const compose = read('infra/docker/docker-compose.yml')
  const icecast = compose.split(/^ {2}icecast:\s*$/m)[1].split(/^ {2}[a-z-]+:\s*$/m)[0]
  assert.match(icecast, /icecast\.xml:\/config\/icecast\.xml:ro/)
  assert.match(icecast, /exit 1/, 'bez haseł z env usługa nie startuje')
  assert.doesNotMatch(icecast, /ports:/)
  const caddy = read('infra/caddy/Caddyfile')
  assert.match(caddy, /handle \/live\/msza\.mp3 \{[\s\S]*?reverse_proxy icecast:8000/)
  assert.match(caddy, /handle \/live\/\* \{\s*respond 404/)
})

test('Icecast (ADR-0135): słuchacz zaczyna od pełnych ramek MP3 i 5 s zapasu', () => {
  const xml = read('infra/icecast/icecast.xml')
  assert.match(xml, /<intro>\/msza-intro\.mp3<\/intro>/)
  assert.match(xml, /<burst-size>42000<\/burst-size>/)
  const compose = read('infra/docker/docker-compose.yml')
  assert.match(compose, /icecast\/msza-intro\.mp3:\/usr\/share\/icecast\/web\/msza-intro\.mp3:ro/)
  const intro = readFileSync(join(ROOT, 'infra/icecast/msza-intro.mp3'))
  // Icecast 2.4.4 odejmuje długość wstępu od zapasu blokami po 1400 B; inna długość
  // przekręca licznik bez znaku i słuchacz traci cały zapas.
  assert.equal(intro.length, 1400)
  // 7 ramek MPEG-2 Layer III, 64 kb/s, 24 kHz (192 B), mono - jak strumień nadawcy (ADR-0131).
  for (let i = 0; i < 7; i += 1) {
    const [sync, version, rate, channels] = intro.subarray(i * 192, i * 192 + 4)
    assert.deepEqual([sync, version, rate, channels >> 6], [0xff, 0xf3, 0x84, 3])
  }
})
