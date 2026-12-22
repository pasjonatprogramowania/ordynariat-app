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

/** Górny limit zakresu semver, np. '<6.1.0' -> '6.1.0'. */
function upperBound(zakres) {
  return zakres.match(/<([0-9]+(?:\.[0-9]+)*)/)?.[1]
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

test('typescript ma ignore z limitem równym górnemu limitowi peer range typescript-eslint', () => {
  const wpis = (NPM?.ignore ?? []).find((w) => w['dependency-name'] === 'typescript')
  assert.ok(
    wpis,
    'dependabot.yml musi ignorować typescript powyżej limitu wspieranego przez typescript-eslint',
  )
  const zakres = (wpis.versions ?? []).find((z) => lowerBound(z))
  assert.ok(
    zakres,
    `reguła ignore typescript musi mieć zakres >=X, jest: ${(wpis.versions ?? []).join(', ')}`,
  )

  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'))
  const peer = lock.packages?.['node_modules/typescript-eslint']?.peerDependencies?.typescript
  assert.ok(peer, 'package-lock.json nie ma peerDependencies.typescript dla typescript-eslint')
  const gorny = upperBound(peer)
  assert.ok(gorny, `nie umiem odczytać górnego limitu z peer range ${peer}`)

  assert.equal(
    normalizeVersion(lowerBound(zakres)),
    normalizeVersion(gorny),
    `typescript-eslint (${peer}) wspiera typescript tylko do ${gorny}, a dependabot.yml ignoruje od ${lowerBound(zakres)}: podnieś limit w .github/dependabot.yml`,
  )
})

test('docs/architecture/podatnosci.md § 6 wymienia każdą grupę npm', () => {
  const tekst = readFileSync(join(ROOT, 'docs', 'architecture', 'podatnosci.md'), 'utf8')
  const sekcja = tekst.match(/## 6\.[^\n]*\n([\s\S]*?)(?=\n## 7\.)/)?.[1]
  assert.ok(sekcja, 'podatnosci.md ma mieć sekcję § 6')
  for (const nazwa of Object.keys(GRUPY)) {
    assert.ok(sekcja.includes(nazwa), `§ 6 nie opisuje grupy npm ${nazwa}`)
  }
})
