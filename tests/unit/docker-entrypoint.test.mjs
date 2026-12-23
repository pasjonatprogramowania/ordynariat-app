// Testy zachowania entrypointu kontenera API (apps/api/docker-entrypoint.sh).
// Skrypt uruchamiamy przez `sh` bez binarki PocketBase (/pb/pocketbase istnieje
// wyłącznie w obrazie). Ścieżki pozytywne dochodzą do wywołania binarki i kończą
// się jej brakiem (exit 127); asercje sprawdzają wtedy wypisaną konfigurację.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SKRYPT = join(ROOT, 'apps', 'api', 'docker-entrypoint.sh').split('\\').join('/')

// Wartości fikcyjne do testów: nie są deweloperskimi placeholderami.
const WARTOSC_SEKRETU = 'x'.repeat(32)
const DLUGIE_HASLO = 'x'.repeat(20)

/** Bazowe środowisko produkcyjne, które przechodzi całą walidację (0). */
const PRODUKCJA = {
  APP_ENV: 'production',
  DEPLOY_PROFILE: 'production',
  APP_ADDRESS: 'https://ordynariat.example',
  PB_ENCRYPTION_KEY: WARTOSC_SEKRETU,
  CONSENT_IP_PEPPER: WARTOSC_SEKRETU,
  OTP_IP_SALT: WARTOSC_SEKRETU,
  MAIL_FROM: 'noreply@ordynariat.example',
  PB_ADMIN_EMAIL: 'admin@ordynariat.example',
  PB_ADMIN_PASSWORD: DLUGIE_HASLO,
}

/**
 * Buduje środowisko procesu: tylko PATH (i SYSTEMROOT na Windows), żeby
 * zmienne z powłoki dewelopera nie wpływały na wynik. Wartość `null` usuwa zmienną.
 */
function srodowisko(zmiany) {
  const env = {
    PATH: process.env.PATH ?? process.env.Path ?? '',
    SYSTEMROOT: process.env.SYSTEMROOT ?? '',
  }
  for (const [klucz, wartosc] of Object.entries(zmiany)) {
    if (wartosc !== null) env[klucz] = wartosc
  }
  return env
}

function uruchom(zmiany) {
  return spawnSync('sh', [SKRYPT], {
    cwd: ROOT,
    env: srodowisko(zmiany),
    encoding: 'utf8',
    timeout: 20_000,
  })
}

function produkcja(nadpisania) {
  return { ...PRODUKCJA, ...nadpisania }
}

test('produkcja odrzuca placeholder z .env.example jako PB_ADMIN_PASSWORD', () => {
  const wynik = uruchom(produkcja({ PB_ADMIN_PASSWORD: 'zmien-mnie-na-dlugie-haslo' }))
  assert.equal(wynik.status, 1)
  assert.match(wynik.stderr, /PB_ADMIN_PASSWORD zawiera wartość deweloperską/)
})

test('produkcja odrzuca PB_ADMIN_PASSWORD krótsze niż 16 znaków', () => {
  const wynik = uruchom(produkcja({ PB_ADMIN_PASSWORD: 'x'.repeat(8) }))
  assert.equal(wynik.status, 1)
  assert.match(wynik.stderr, /PB_ADMIN_PASSWORD musi mieć co najmniej 16 znaków/)
})

test('produkcja odrzuca PB_ADMIN_PASSWORD równe PB_ADMIN_EMAIL', () => {
  const adres = 'admin-konto-ordynariat@ordynariat.example'
  const wynik = uruchom(produkcja({ PB_ADMIN_EMAIL: adres, PB_ADMIN_PASSWORD: adres }))
  assert.equal(wynik.status, 1)
  assert.match(wynik.stderr, /PB_ADMIN_PASSWORD nie może być takie samo jak PB_ADMIN_EMAIL/)
})

test('produkcja wymaga niepustego PB_ADMIN_PASSWORD', () => {
  const wynik = uruchom(produkcja({ PB_ADMIN_PASSWORD: null }))
  assert.equal(wynik.status, 1)
  assert.match(wynik.stderr, /PB_ADMIN_PASSWORD jest wymagane w produkcji/)
})

test('produkcja nie odrzuca poprawnego hasła administratora (regresja)', () => {
  const wynik = uruchom(produkcja({}))
  assert.doesNotMatch(wynik.stderr, /BŁĄD: PB_ADMIN_PASSWORD/)
  assert.match(wynik.stdout, /zakładanie konta superadministratora/)
})

test('produkcja ustawia --origins PocketBase na adres aplikacji i origin Cordovy', () => {
  const wynik = uruchom(produkcja({}))
  assert.match(wynik.stdout, /--origins=https:\/\/ordynariat\.example,https:\/\/localhost\b/)
})

test('APP_ADDRESS z portem i ukośnikiem daje origin bez ścieżki', () => {
  const wynik = uruchom(produkcja({ APP_ADDRESS: 'https://ordynariat.example:8443/aplikacja/' }))
  assert.match(wynik.stdout, /--origins=https:\/\/ordynariat\.example:8443,https:\/\/localhost\b/)
})

test('APP_ADDRESS bez schematu jest traktowany jako https', () => {
  const wynik = uruchom(produkcja({ APP_ADDRESS: 'ordynariat.example' }))
  assert.match(wynik.stdout, /--origins=https:\/\/ordynariat\.example,https:\/\/localhost\b/)
})

test('pusty lub nieobsługiwany APP_ADDRESS przerywa start w produkcji', () => {
  for (const adres of ['', 'ftp://ordynariat.example']) {
    const wynik = uruchom(produkcja({ APP_ADDRESS: adres }))
    assert.equal(wynik.status, 1, `APP_ADDRESS='${adres}'`)
    assert.match(wynik.stderr, /APP_ADDRESS/, `APP_ADDRESS='${adres}'`)
  }
})

test('poza produkcją nie dokłada --origins (zachowanie dev bez zmian)', () => {
  const wynik = uruchom(produkcja({ APP_ENV: 'development', DEPLOY_PROFILE: 'local' }))
  assert.doesNotMatch(wynik.stdout, /--origins=/)
  assert.doesNotMatch(wynik.stderr, /BŁĄD/)
})

test('tymczasowy serwer startowy słucha na 127.0.0.1:8091 i przekazuje PB_URL do seeda/importu', () => {
  const tresc = readFileSync(SKRYPT, 'utf8')
  assert.match(tresc, /TEMP_PORT=8091/)
  assert.match(tresc, /TEMP_URL="http:\/\/127\.0\.0\.1:\$TEMP_PORT"/)
  assert.match(tresc, /TEMP_SERVE_ARGS="serve --http=127\.0\.0\.1:\$TEMP_PORT \$SERVE_COMMON"/)
  assert.match(tresc, /SERVE_ARGS="serve --http=0\.0\.0\.0:8090 \$SERVE_COMMON"/)
  assert.match(tresc, /\$PB_BIN \$TEMP_SERVE_ARGS &/)
  assert.match(tresc, /wget -qO- "\$TEMP_URL\/api\/health"/)
  for (const sciezka of [
    '/app/apps/api/seed/worker.mjs',
    '/app/apps/api/seed/seed.mjs',
    '/app/apps/api/seed/seed-pilgrimages.mjs',
    '/app/apps/api/content/import.mjs',
  ]) {
    assert.ok(tresc.includes(`PB_URL="$TEMP_URL" node ${sciezka}`), `brak PB_URL="$TEMP_URL" dla ${sciezka}`)
  }
})

test('klucz odzyskiwania czatu: krótki przerywa start, brak w produkcji daje ostrzeżenie (#814)', () => {
  const krotki = uruchom(produkcja({ CHAT_E2EE_KEK_V1: 'x'.repeat(31) }))
  assert.equal(krotki.status, 1)
  assert.match(krotki.stderr, /CHAT_E2EE_KEK_V1 musi mieć co najmniej 32 znaki/)

  // Hook przycina białe znaki, więc start liczy długość tak samo.
  assert.equal(uruchom(produkcja({ CHAT_E2EE_KEK_V1: 'x'.repeat(31) + ' ' })).status, 1)

  for (const brak of [{}, { CHAT_E2EE_KEK_V1: ' '.repeat(40) }])
    assert.match(uruchom(produkcja(brak)).stderr, /UWAGA: brak CHAT_E2EE_KEK_V1/)
  assert.doesNotMatch(uruchom(produkcja({ CHAT_E2EE_KEK_V1: WARTOSC_SEKRETU })).stderr, /CHAT_E2EE_KEK_V1/)
})

test('compose i .env.example przekazują klucz odzyskiwania czatu do API (#814)', () => {
  const compose = readFileSync(join(ROOT, 'infra', 'docker', 'docker-compose.yml'), 'utf8')
  assert.match(compose, /^ {6}CHAT_E2EE_KEK_V1: '\$\{CHAT_E2EE_KEK_V1:-\}'$/m)
  assert.match(readFileSync(join(ROOT, '.env.example'), 'utf8'), /^CHAT_E2EE_KEK_V1=$/m)
})
