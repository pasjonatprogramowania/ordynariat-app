// Testy Caddyfile (D-04): routing, fallback SPA, blokada /_/ i higiena sekretów.
// Caddyfile tworzy inny agent równolegle — ten test go tylko sprawdza.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, dirname, extname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const SCIEZKA = join(ROOT, 'infra', 'caddy', 'Caddyfile')

const tresc = readFileSync(SCIEZKA, 'utf8')

test('adres pochodzi ze zmiennej środowiskowej APP_ADDRESS', () => {
  assert.match(tresc, /\{\$APP_ADDRESS/)
})

test('/healthz odpowiada 200 z treścią ok', () => {
  assert.match(tresc, /handle \/healthz/)
  assert.match(tresc, /respond "ok" 200/)
})

test('panel diagnostyczny /_/ jest zablokowany (respond 404)', () => {
  // Blokada MUSI być w `handle` - `respond` jest w kolejności Caddy po
  // grupach handle i przepuściłby /_/ do fallbacku SPA (błąd złapany na żywym stosie).
  assert.match(tresc, /handle \/_\/\*/)
  assert.match(tresc, /respond 404/)
})

test('/api/* trafia do api:8090', () => {
  assert.match(tresc, /reverse_proxy api:8090/)
})

test('/admin/* trafia do admin:8080', () => {
  assert.match(tresc, /reverse_proxy admin:8080/)
})

test('pozostałe ścieżki trafiają do web:8080', () => {
  assert.match(tresc, /reverse_proxy web:8080/)
})

test('włączona jest kompresja zstd i gzip', () => {
  assert.match(tresc, /encode zstd gzip/)
})

test('logi są w formacie json', () => {
  // Filtr usuwa Authorization/query, a `wrap json` koduje wynik jako JSON.
  assert.match(tresc, /wrap json|format json/)
})

test('kolejność bloków: /api, potem /admin, na końcu ogólny handle', () => {
  const api = tresc.indexOf('handle /api/*')
  const admin = tresc.indexOf('handle /admin/*')
  // Ogólny blok to `handle {` bez selektora ścieżki.
  const ogolny = tresc.indexOf('handle {')
  assert.ok(api !== -1 && admin !== -1 && ogolny !== -1, 'brak któregoś z bloków handle')
  assert.ok(api < admin, 'blok /api/* ma być przed /admin/*')
  assert.ok(admin < ogolny, 'blok /admin/* ma być przed ogólnym handle')
})

test('ingest mszy: pełny dupleks HTTP/1.1, bez logu dostępu i tylko PUT źródła (ADR-0115)', () => {
  // Bez pełnego dupleksu Caddy nie odda nadawcy odpowiedzi 200/401 w trakcie PUT.
  assert.match(tresc, /servers \{\s*enable_full_duplex\s*\}/)
  const ingest = tresc.slice(tresc.indexOf('{$INGEST_ADDRESS'))
  assert.match(ingest, /method PUT\s+path \/live\/msza\.mp3/)
  assert.match(ingest, /respond 404/)
  assert.ok(!/^\s*log\b/m.test(ingest), 'log dostępu zapisałby nagłówek Authorization')
})

test('brak przypięcia latest w obrazach i zależnościach', () => {
  assert.ok(!tresc.includes('latest'), 'Caddyfile nie może odwoływać się do latest')
})

test('dołączane są dodatkowe fragmenty z /etc/caddy/extra/', () => {
  assert.match(tresc, /import \/etc\/caddy\/extra\/\*\.caddy/)
})

test('brak oczywistych sekretów w treści', () => {
  const male = tresc.toLowerCase()
  assert.ok(!male.includes('password'), 'słowo password w Caddyfile')
  assert.ok(!male.includes('passwd'), 'słowo passwd w Caddyfile')
  assert.ok(!/token\s*[:=]/.test(male), 'przypisanie tokena w Caddyfile')
  assert.ok(!/secret\s*[:=]/.test(male), 'przypisanie sekretu w Caddyfile')
})

// Wersja obrazu Caddy przypięta we wszystkich miejscach infra i CI (#403).
const WERSJA_CADDY = '2.11.9'
const ROZSZERZENIA_TEKSTOWE = new Set(['.yml', '.yaml', '.sh', '.md', '.example', '.caddy'])

/** Rekurencyjnie zwraca pliki tekstowe z katalogu (pomija dane modeli). */
function plikiTekstowe(katalog) {
  const wynik = []
  for (const wpis of readdirSync(katalog, { withFileTypes: true })) {
    const sciezka = join(katalog, wpis.name)
    if (wpis.isDirectory()) {
      if (wpis.name !== 'data') wynik.push(...plikiTekstowe(sciezka))
    } else if (ROZSZERZENIA_TEKSTOWE.has(extname(wpis.name))) {
      wynik.push(sciezka)
    }
  }
  return wynik
}

test(`wszystkie przypięcia caddy:<wersja>-alpine w infra i .github mają wersję ${WERSJA_CADDY}`, () => {
  const trafienia = []
  for (const katalog of [join(ROOT, 'infra'), join(ROOT, '.github')]) {
    for (const plik of plikiTekstowe(katalog)) {
      for (const m of readFileSync(plik, 'utf8').matchAll(/caddy:(\d+\.\d+\.\d+)-alpine/g)) {
        trafienia.push({ plik: relative(ROOT, plik), wersja: m[1] })
      }
    }
  }
  assert.ok(trafienia.length >= 3, `za mało przypięć obrazu caddy: ${trafienia.length}`)
  const inne = trafienia.filter((t) => t.wersja !== WERSJA_CADDY)
  assert.deepEqual(inne, [], `przypięcia z inną wersją niż ${WERSJA_CADDY}`)
})

test(`macierz Trivy w security.yml skanuje obraz caddy:${WERSJA_CADDY}-alpine`, () => {
  const security = readFileSync(join(ROOT, '.github', 'workflows', 'security.yml'), 'utf8')
  assert.match(
    security,
    new RegExp(`^\\s*- caddy:${WERSJA_CADDY.replaceAll('.', '\\.')}-alpine@sha256:[0-9a-f]{64}\\s*$`, 'm'),
  )
})
