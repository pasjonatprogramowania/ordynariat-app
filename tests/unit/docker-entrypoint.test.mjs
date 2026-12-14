// Testy zachowania entrypointu kontenera API (apps/api/docker-entrypoint.sh).
// Skrypt uruchamiamy przez `sh` bez binarki PocketBase (/pb/pocketbase istnieje
// wyłącznie w obrazie). Ścieżki pozytywne dochodzą do wywołania binarki i kończą
// się jej brakiem (exit 127); asercje sprawdzają wtedy wypisaną konfigurację.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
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
