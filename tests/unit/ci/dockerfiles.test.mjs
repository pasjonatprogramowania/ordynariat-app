// Testy obrazów Docker (D-02, D-03): wieloetapowość, przypięte wersje,
// brak sekretów i wycieków kontekstu, jedna wersja PocketBase w repo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const WEB_SCIEZKA = join(ROOT, 'infra', 'docker', 'web.Dockerfile')
const ADMIN_SCIEZKA = join(ROOT, 'infra', 'docker', 'admin.Dockerfile')
const API_SCIEZKA = join(ROOT, 'apps', 'api', 'Dockerfile')

const web = readFileSync(WEB_SCIEZKA, 'utf8')
const admin = readFileSync(ADMIN_SCIEZKA, 'utf8')
const api = readFileSync(API_SCIEZKA, 'utf8')

const etapy = (tresc) => tresc.split('\n').filter((linia) => linia.trimStart().startsWith('FROM'))

const DOCKERFILE_FRONTU = { 'web.Dockerfile': web, 'admin.Dockerfile': admin }

for (const [nazwa, tresc] of Object.entries(DOCKERFILE_FRONTU)) {
  test(`${nazwa} jest wieloetapowy (co najmniej 2 FROM)`, () => {
    assert.ok(etapy(tresc).length >= 2, `${nazwa} ma mieć co najmniej 2 etapy`)
  })

  test(`${nazwa} buduje na node:24-alpine (LTS, ADR-0065)`, () => {
    assert.match(tresc, /FROM node:24-alpine@sha256:[0-9a-f]{64} AS node-base/)
  })

  test(`${nazwa} serwuje przez przypięty nginx 1.31.7-alpine`, () => {
    assert.ok(
      /FROM nginxinc\/nginx-unprivileged:1\.31\.7-alpine/.test(tresc) ||
        /FROM nginx:1\.31\.7-alpine/.test(tresc),
      `${nazwa} ma używać nginx:1.31.7-alpine albo nginxinc/nginx-unprivileged:1.31.7-alpine`,
    )
  })

  test(`${nazwa} kopiuje wynik buildu (COPY --from=build)`, () => {
    assert.match(tresc, /COPY --from=build/)
  })

  test(`${nazwa} nie kopiuje .env z hosta`, () => {
    assert.ok(!/COPY.*\.env/.test(tresc), `${nazwa} kopiuje .env`)
  })

  test(`${nazwa} nie kopiuje node_modules z hosta`, () => {
    assert.ok(!/COPY.*node_modules/.test(tresc), `${nazwa} kopiuje node_modules`)
  })

  test(`${nazwa} kopiuje scripts/csp.mjs i typy wymagane przez vite.config`, () => {
    assert.match(tresc, /COPY scripts\/csp\.mjs scripts\/csp\.d\.mts scripts\//)
  })
}

const WORKERY = ['push-worker', 'media-worker']
const dockerfileWorkera = (nazwa) => readFileSync(join(ROOT, 'apps', nazwa, 'Dockerfile'), 'utf8')

test('każdy obraz na serwer aktualizuje pakiety Alpine (ADR-0166)', () => {
  const ostatniEtap = (tresc) => tresc.slice(tresc.lastIndexOf('\nFROM '))
  const etapNginx = (tresc) => tresc.slice(tresc.indexOf('AS nginx-base'), tresc.indexOf('AS node-base'))
  const etapy = { api: ostatniEtap(api), web: etapNginx(web), admin: etapNginx(admin) }
  for (const nazwa of WORKERY) etapy[nazwa] = ostatniEtap(dockerfileWorkera(nazwa))
  for (const [nazwa, tresc] of Object.entries(etapy)) {
    assert.match(tresc, /^RUN apk upgrade --no-cache/m, `${nazwa}: brak apk upgrade`)
  }
})

test('workery nie mają w obrazie npm (ADR-0166)', () => {
  for (const nazwa of WORKERY) {
    const tresc = dockerfileWorkera(nazwa)
    const usuniecie = tresc.match(/rm -rf .*/)
    assert.ok(usuniecie, `${nazwa}: npm zostaje w obrazie`)
    for (const sciezka of ['/usr/local/lib/node_modules', '/usr/local/bin/corepack', '/opt/yarn*']) {
      assert.ok(usuniecie[0].includes(sciezka), `${nazwa}: zostaje ${sciezka}`)
    }
    assert.ok(usuniecie.index > tresc.lastIndexOf('npm ci'), `${nazwa}: npm usunięty przed npm ci`)
  }
})

test('push-worker instaluje zależności z głównego package-lock.json (#787)', () => {
  // Drugi plik blokady rozjeżdżał się przy każdym PR Dependabota, bo bot aktualizuje tylko główny.
  const worker = readFileSync(join(ROOT, 'apps', 'push-worker', 'Dockerfile'), 'utf8')
  assert.match(worker, /^COPY package\.json package-lock\.json \.\/$/m)
  assert.match(worker, /npm ci --omit=dev --workspace @ordynariat\/push-worker/)
  const override = readFileSync(join(ROOT, 'infra', 'docker', 'docker-compose.override.yml'), 'utf8')
  const release = readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8')
  assert.match(override, /context: \.\.\/\.\.\n\s+dockerfile: apps\/push-worker\/Dockerfile/)
  assert.match(release, /context: \.\n\s+dockerfile: apps\/push-worker\/Dockerfile/)
})

test('żadna aplikacja z workspaces nie ma własnego package-lock.json (#787)', () => {
  for (const group of ['apps', 'packages']) {
    for (const name of readdirSync(join(ROOT, group))) {
      assert.ok(
        !existsSync(join(ROOT, group, name, 'package-lock.json')),
        `${group}/${name} ma drugi plik blokady`,
      )
    }
  }
})

test('API buduje na alpine:3.24', () => {
  assert.match(api, /FROM alpine:3\.24/)
})

test('API weryfikuje sumę SHA256 binarki (PB_SHA256 i sha256sum -c)', () => {
  assert.match(api, /PB_SHA256/)
  assert.match(api, /sha256sum -c/)
})

test('API działa jako użytkownik pocketbase (USER)', () => {
  assert.match(api, /USER pocketbase/)
})

test('API wystawia port 8090', () => {
  assert.match(api, /EXPOSE 8090/)
})

test('API deklaruje wolumen /pb/pb_data', () => {
  assert.match(api, /VOLUME \/pb\/pb_data/)
})

test('API ma HEALTHCHECK', () => {
  assert.match(api, /HEALTHCHECK/)
})

test('w infra/docker i .env.example jest tylko wersja PocketBase 0.40.6', () => {
  const pliki = readdirSync(join(ROOT, 'infra', 'docker'))
    .filter((nazwa) => !nazwa.endsWith('.md') && nazwa !== '.gitkeep')
    .map((nazwa) => join(ROOT, 'infra', 'docker', nazwa))
  pliki.push(join(ROOT, '.env.example'))
  // Sprawdzamy wyłącznie przypisania PB_VERSION - adresy IP w healthcheckach
  // (127.0.0.1, 0.0.0.0) nie są wersjami PocketBase.
  const znalezione = new Set()
  for (const sciezka of pliki) {
    const tresc = readFileSync(sciezka, 'utf8')
    for (const m of tresc.matchAll(/PB_VERSION[=:\s'"]+v?(\d+\.\d+\.\d+)/g)) znalezione.add(m[1])
  }
  assert.deepEqual([...znalezione], ['0.40.6'], `wersje PocketBase: ${[...znalezione].join(', ')}`)
})
