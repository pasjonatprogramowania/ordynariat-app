// Testy konfiguracji Dependabota (R-12, ADR-0009 pkt 7): podział grup npm.
// Każda grupa łącząca wzorzec '*' może zbierać tylko minor i patch; major
// idzie osobno, bo jeden pakiet z niezgodnym peer range czerwieni całą PR (#751).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const DEPENDABOT = YAML.parse(readFileSync(join(ROOT, '.github', 'dependabot.yml'), 'utf8'))
const NPM = DEPENDABOT.updates.find((u) => u['package-ecosystem'] === 'npm')
const GRUPY = NPM?.groups ?? {}
const LOCK = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'))

/** Dopasowanie wzorca Dependabota: dokładna nazwa albo glob z '*'. */
function matches(wzorzec, nazwa) {
  const czesci = wzorzec.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(`^${czesci.join('.*')}$`).test(nazwa)
}

/** Nazwy grup, do których trafi dana zależność (z pominięciem exclude-patterns). */
function groupsFor(nazwa) {
  return Object.entries(GRUPY)
    .filter(([, grupa]) => (grupa.patterns ?? []).some((p) => matches(p, nazwa)))
    .filter(([, grupa]) => !(grupa['exclude-patterns'] ?? []).some((p) => matches(p, nazwa)))
    .map(([nazwaGrupy]) => nazwaGrupy)
}

/** Dolny limit zakresu semver, np. '>=6.1.0' -> '6.1.0'. */
function lowerBound(zakres) {
  return zakres.match(/>=\s*([0-9]+(?:\.[0-9]+)*)/)?.[1]
}

function normalizeVersion(wersja) {
  const czesci = wersja.split('.').map(Number)
  while (czesci.length < 3) czesci.push(0)
  return czesci.join('.')
}

/** Porównanie wersji: ujemne, gdy a < b; zero, gdy równe. */
function porownajWersje(a, b) {
  const x = normalizeVersion(a).split('.').map(Number)
  const y = normalizeVersion(b).split('.').map(Number)
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

/** Najwyższa wersja wspierana przez peer range: jawne '<X' albo '^X.Y.Z'. */
function najwyzszaWspierana(zakres) {
  const mniej = zakres.match(/<\s*([0-9]+(?:\.[0-9]+)*)/)
  if (mniej) return normalizeVersion(mniej[1])
  const karetka = zakres.match(/\^\s*([0-9]+)\.([0-9]+)\.([0-9]+)/)
  if (!karetka) return undefined
  const glowna = Number(karetka[1])
  const poboczna = Number(karetka[2])
  if (glowna > 0) return `${glowna + 1}.0.0`
  if (poboczna > 0) return `0.${poboczna + 1}.0`
  return `0.0.${Number(karetka[3]) + 1}`
}

/** Następny minor, np. '0.21.3' -> '0.22.0'. */
function nastepnyMinor(wersja) {
  const [glowna, poboczna] = normalizeVersion(wersja).split('.').map(Number)
  return `${glowna}.${poboczna + 1}.0`
}

/**
 * Ocena limitu ignore wobec najwyższej bezpiecznej wersji.
 * 'za wysoko' przepuszcza niezgodną wersję, 'za nisko' tylko nadmiernie blokuje.
 */
function ocenLimit(limitIgnore, najwyzszaBezpieczna) {
  const wynik = porownajWersje(limitIgnore, najwyzszaBezpieczna)
  if (wynik === 0) return 'ok'
  return wynik > 0 ? 'za wysoko' : 'za nisko'
}

/**
 * Wspólny sprawdzian wpisu ignore: za wysoki limit to błąd, za niski tylko uwaga.
 * t pochodzi z node:test (t.diagnostic).
 */
function sprawdzLimitIgnore(t, nazwa, najwyzszaBezpieczna, uzasadnienie) {
  const wpis = (NPM?.ignore ?? []).find((w) => w['dependency-name'] === nazwa)
  assert.ok(wpis, `dependabot.yml musi ignorować ${nazwa}: ${uzasadnienie}`)
  const zakres = (wpis.versions ?? []).find((z) => lowerBound(z))
  assert.ok(zakres, `reguła ignore ${nazwa} musi mieć zakres >=X, jest: ${(wpis.versions ?? []).join(', ')}`)
  const limit = lowerBound(zakres)
  const ocena = ocenLimit(limit, najwyzszaBezpieczna)
  if (ocena === 'za nisko') {
    t.diagnostic(
      `${nazwa}: ignore od ${limit}, a bezpiecznie można od ${najwyzszaBezpieczna} — limit za niski blokuje zgodne aktualizacje, ale nie zagraża`,
    )
  }
  assert.notEqual(
    ocena,
    'za wysoko',
    `${nazwa}: ignore od ${limit} przepuszcza wersję powyżej wspieranej ${najwyzszaBezpieczna}: podnieś limit w .github/dependabot.yml`,
  )
}

test('dependabot.yml ma wpis npm z grupami', () => {
  assert.ok(NPM, 'dependabot.yml ma mieć wpis package-ecosystem: npm')
  assert.ok(Object.keys(GRUPY).length > 0, 'wpis npm ma mieć zdefiniowane grupy')
})

test('żadna grupa npm nie łączy aktualizacji major pod wzorcem *', () => {
  for (const [nazwa, grupa] of Object.entries(GRUPY)) {
    if (!(grupa.patterns ?? []).includes('*')) continue
    // Brak update-types = Dependabot bierze wszystkie typy, w tym major.
    const typy = grupa['update-types'] ?? ['major', 'minor', 'patch']
    assert.ok(
      !typy.includes('major'),
      `grupa ${nazwa} ma wzorzec * i przyjmuje major: jeden niezgodny pakiet czerwieni całą PR`,
    )
  }
})

test('pocketbase jest wyłączony ze wspólnej grupy npm', () => {
  const wspolne = Object.entries(GRUPY).filter(([, grupa]) => (grupa.patterns ?? []).includes('*'))
  assert.ok(wspolne.length > 0, 'brak wspólnej grupy npm ze wzorcem *')
  for (const [nazwa, grupa] of wspolne) {
    assert.ok(
      (grupa['exclude-patterns'] ?? []).some((p) => matches(p, 'pocketbase')),
      `grupa ${nazwa} musi wykluczać pocketbase (klient zmienia API między minorami, ADR-0002)`,
    )
  }
})

test('eslint i @eslint/js trafiają do jednej grupy', () => {
  const wspolne = groupsFor('eslint').filter((n) => groupsFor('@eslint/js').includes(n))
  assert.ok(wspolne.length > 0, 'eslint i @eslint/js muszą być w tej samej grupie npm')
})

test('@commitlint/cli i @commitlint/lint trafiają do jednej grupy', () => {
  const wspolne = groupsFor('@commitlint/cli').filter((n) => groupsFor('@commitlint/lint').includes(n))
  assert.ok(wspolne.length > 0, '@commitlint/cli i @commitlint/lint muszą być w tej samej grupie npm')
})

test('ocenLimit: równy limit jest ok, wyższy groźny, niższy tylko ostrzega', () => {
  assert.equal(ocenLimit('6.1.0', '6.1.0'), 'ok')
  assert.equal(ocenLimit('6.1', '6.1.0'), 'ok')
  assert.equal(ocenLimit('6.2.0', '6.1.0'), 'za wysoko')
  assert.equal(ocenLimit('6.0.0', '6.1.0'), 'za nisko')
  assert.equal(ocenLimit('0.22.0', '0.21.3'), 'za wysoko')
})

test('limit otwartych PR-ów npm pozwala na wszystkie grupy', () => {
  assert.ok(
    (NPM?.['open-pull-requests-limit'] ?? 0) >= 10,
    'open-pull-requests-limit npm musi być >= 10: podział na grupy daje ok. 9 PR-ów, a PocketBase ma osobny PR',
  )
})

test('vitest i workbox mają własne grupy tylko dla major', () => {
  const pary = [
    ['npm-vitest', ['vitest', '@vitest/coverage-v8']],
    ['npm-workbox', ['workbox-window', 'workbox-build']],
  ]
  for (const [nazwa, pakiety] of pary) {
    const grupa = GRUPY[nazwa]
    assert.ok(grupa, `brak grupy ${nazwa}`)
    assert.deepEqual(grupa['update-types'], ['major'], `${nazwa} ma grupować tylko major`)
    for (const pakiet of pakiety) {
      assert.ok(groupsFor(pakiet).includes(nazwa), `${pakiet} ma trafiać do ${nazwa}`)
    }
  }
})

test('Playwright przychodzi osobno, bo zmienia przeglądarkę w E2E (#787)', () => {
  assert.ok(GRUPY['npm-minor-patch']['exclude-patterns'].includes('@playwright/test'))
  assert.deepEqual(groupsFor('@playwright/test'), [], 'Playwright ma mieć własny PR')
})

test('sass-embedded: ignorowany od 2.0.0 i poza grupą npm-build', (t) => {
  assert.ok(
    !groupsFor('sass-embedded').includes('npm-build'),
    'sass-embedded nie może być w npm-build: vite 8 nie przyjmuje 2.x',
  )
  const peer = LOCK.packages?.['node_modules/vite']?.peerDependencies?.['sass-embedded']
  assert.ok(peer, 'package-lock.json nie ma peerDependencies.sass-embedded dla vite')
  const gorny = najwyzszaWspierana(peer)
  assert.ok(gorny, `nie umiem odczytać górnego limitu z peer range ${peer}`)
  sprawdzLimitIgnore(t, 'sass-embedded', gorny, `vite deklaruje peer ${peer}`)
})

test('@zxing/library: przypięta wersja dozwolona, ignorowany od następnego minor', (t) => {
  const ui = JSON.parse(readFileSync(join(ROOT, 'packages', 'ui', 'package.json'), 'utf8'))
  const przypieta = ui.dependencies?.['@zxing/library']
  assert.ok(przypieta, 'packages/ui/package.json nie przypina @zxing/library')
  sprawdzLimitIgnore(
    t,
    '@zxing/library',
    nastepnyMinor(przypieta),
    `0.22+ wymaga Node 24, a repo ma Node 22 (.nvmrc); przypięte ${przypieta}`,
  )
})

test('typescript: limit ignore nie wyższy niż górny limit peer range typescript-eslint', (t) => {
  const peer = LOCK.packages?.['node_modules/typescript-eslint']?.peerDependencies?.typescript
  assert.ok(peer, 'package-lock.json nie ma peerDependencies.typescript dla typescript-eslint')
  const gorny = najwyzszaWspierana(peer)
  assert.ok(gorny, `nie umiem odczytać górnego limitu z peer range ${peer}`)
  sprawdzLimitIgnore(t, 'typescript', gorny, `typescript-eslint wspiera typescript ${peer}`)
})

test('docs/architecture/podatnosci.md § 6 wymienia każdą grupę npm', () => {
  const tekst = readFileSync(join(ROOT, 'docs', 'architecture', 'podatnosci.md'), 'utf8')
  const sekcja = tekst.match(/## 6\.[^\n]*\n([\s\S]*?)(?=\n## 7\.)/)?.[1]
  assert.ok(sekcja, 'podatnosci.md ma mieć sekcję § 6')
  for (const nazwa of Object.keys(GRUPY)) {
    assert.ok(sekcja.includes(nazwa), `§ 6 nie opisuje grupy npm ${nazwa}`)
  }
})
