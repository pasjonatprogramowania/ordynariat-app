// Testy docker-compose (D-01): usługi, limity, wolumeny, zależności i sekrety.
// Uwaga: składnię `${VAR:?komunikat}` sprawdzamy na surowym tekście,
// bo parser YAML interpretuje ją jako wartość (i tak ma być).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const BAZA_SCIEZKA = join(ROOT, 'infra', 'docker', 'docker-compose.yml')
const OVERRIDE_SCIEZKA = join(ROOT, 'infra', 'docker', 'docker-compose.override.yml')

const surowaBaza = readFileSync(BAZA_SCIEZKA, 'utf8')
const baza = YAML.parse(surowaBaza)
const nadpisanie = YAML.parse(readFileSync(OVERRIDE_SCIEZKA, 'utf8'))

const USLUGI = ['api', 'web', 'admin', 'caddy', 'icecast']
// Procesy robocze bez portu HTTP: nie mają healthcheck, ale mają te same limity co usługi.
const USLUGI_BEZ_HEALTHCHECK = ['push-worker', 'media-worker']
// Usługi jednorazowe (uruchamiają się przy starcie, kończą po zadaniu): limit pamięci i logowania, bez portów.
const USLUGI_JEDNORAZOWE = ['models']

test('są dokładnie usługi api, web, admin, caddy, icecast, push-worker, media-worker i models', () => {
  assert.deepEqual(
    Object.keys(baza.services).sort(),
    [...USLUGI, ...USLUGI_BEZ_HEALTHCHECK, ...USLUGI_JEDNORAZOWE].sort(),
  )
})

for (const nazwa of USLUGI) {
  test(`usługa ${nazwa} ma healthcheck`, () => {
    assert.ok(baza.services[nazwa]?.healthcheck, `brak healthcheck w usłudze ${nazwa}`)
  })

  test(`usługa ${nazwa} ma limit pamięci (mem_limit)`, () => {
    assert.ok(baza.services[nazwa]?.mem_limit, `brak mem_limit w usłudze ${nazwa}`)
  })

  test(`usługa ${nazwa} ma restart: unless-stopped`, () => {
    assert.equal(baza.services[nazwa]?.restart, 'unless-stopped')
  })

  test(`usługa ${nazwa} loguje przez json-file z limitem 10m`, () => {
    const logowanie = baza.services[nazwa]?.logging
    assert.equal(logowanie?.driver, 'json-file')
    assert.equal(logowanie?.options?.['max-size'], '10m')
  })
}

for (const nazwa of USLUGI_BEZ_HEALTHCHECK) {
  test(`usługa ${nazwa} ma limit pamięci, restart i logowanie`, () => {
    const usluga = baza.services[nazwa]
    assert.ok(usluga?.mem_limit, `brak mem_limit w usłudze ${nazwa}`)
    assert.equal(usluga?.restart, 'unless-stopped')
    assert.equal(usluga?.logging?.driver, 'json-file')
    assert.equal(usluga?.logging?.options?.['max-size'], '10m')
    assert.ok(!usluga?.ports, `usługa ${nazwa} nie może publikować portów`)
  })
}

for (const nazwa of USLUGI_JEDNORAZOWE) {
  test(`usługa jednorazowa ${nazwa} ma limit pamięci, restart on-failure i logowanie`, () => {
    const usluga = baza.services[nazwa]
    assert.ok(usluga?.mem_limit, `brak mem_limit w usłudze ${nazwa}`)
    assert.match(String(usluga?.restart ?? ''), /^on-failure/)
    assert.equal(usluga?.logging?.driver, 'json-file')
    assert.equal(usluga?.logging?.options?.['max-size'], '10m')
    assert.ok(!usluga?.ports, `usługa ${nazwa} nie może publikować portów`)
  })
}

test('w bazie TYLKO caddy publikuje porty', () => {
  assert.ok((baza.services.caddy?.ports ?? []).length > 0, 'caddy ma publikować porty')
  for (const nazwa of ['api', 'web', 'admin', ...USLUGI_BEZ_HEALTHCHECK, ...USLUGI_JEDNORAZOWE]) {
    assert.ok(!baza.services[nazwa]?.ports, `usługa ${nazwa} nie może publikować portów w bazie`)
  }
})

test('api montuje wolumen pb_data', () => {
  const wolumeny = (baza.services.api?.volumes ?? []).map(String)
  assert.ok(
    wolumeny.some((w) => w.startsWith('pb_data:')),
    'api ma montować pb_data',
  )
})

test('caddy montuje wolumeny caddy_data, caddy_config i caddy_logs', () => {
  const wolumeny = (baza.services.caddy?.volumes ?? []).map(String)
  for (const nazwa of ['caddy_data', 'caddy_config', 'caddy_logs']) {
    assert.ok(
      wolumeny.some((w) => w.startsWith(`${nazwa}:`)),
      `brak wolumenu ${nazwa} w caddy`,
    )
  }
})

test('caddy zależy od api, web i admin z warunkiem service_healthy', () => {
  const zaleznosci = baza.services.caddy?.depends_on ?? {}
  for (const nazwa of ['api', 'web', 'admin']) {
    assert.equal(zaleznosci[nazwa]?.condition, 'service_healthy', `brak service_healthy dla ${nazwa}`)
  }
})

test('wymagane hasła używają składni ${...:?...} (błąd startu zamiast pustego hasła)', () => {
  for (const zmienna of ['PB_ADMIN_EMAIL', 'PB_ADMIN_PASSWORD']) {
    assert.match(surowaBaza, new RegExp(`\\$\\{${zmienna}:\\?[^}]+\\}`))
  }
})

test('override publikuje 8090 (api) i 8080:80 (caddy)', () => {
  const portyApi = (nadpisanie.services?.api?.ports ?? []).map(String)
  const portyCaddy = (nadpisanie.services?.caddy?.ports ?? []).map(String)
  assert.ok(
    portyApi.some((p) => p.includes('8090')),
    'override ma publikować 8090 dla api',
  )
  assert.ok(
    portyCaddy.some((p) => p.includes('8080:80')),
    'override ma publikować 8080:80 dla caddy',
  )
})

test('override: Caddy przyjmuje dowolny Host, a web woła API przez 8080', () => {
  assert.equal(nadpisanie.services.caddy.environment.APP_ADDRESS, ':80')
  assert.equal(nadpisanie.services.web.build.args.VITE_PB_URL, '${VITE_PB_URL:-http://localhost:8080}')
})

test('docker compose config przechodzi (opcjonalnie, gdy docker jest dostępny)', (t) => {
  let dockerDostepny = true
  try {
    execFileSync('docker', ['--version'], { stdio: 'pipe' })
  } catch {
    dockerDostepny = false
  }
  if (!dockerDostepny) t.skip('brak dockera w tym środowisku')

  // Minimalny env tylko do walidacji składni config (bez sekretów produkcyjnych).
  const katalog = mkdtempSync(join(tmpdir(), 'ordynariat-compose-'))
  const envSciezka = join(katalog, '.env')
  writeFileSync(
    envSciezka,
    [
      'IMAGE_TAG=test',
      'APP_ADDRESS=http://localhost:8080',
      'PB_ADMIN_EMAIL=test@example.com',
      'PB_ADMIN_PASSWORD=Testowe-haslo-12345',
      'VITE_PB_URL=http://localhost:8080',
      'PB_SHA256=' + '0'.repeat(64),
      '',
    ].join('\n'),
  )
  const wynik = execFileSync('docker', ['compose', '-f', BAZA_SCIEZKA, '--env-file', envSciezka, 'config'], {
    encoding: 'utf8',
    timeout: 60000,
  })
  assert.match(wynik, /services:/)
})
