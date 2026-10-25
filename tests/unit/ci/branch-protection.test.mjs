// Test spójności ochrony gałęzi (D-08): wymagane checki z operacje.md
// kontra nazwy jobów z ci.yml. Rozjazd cicho znosi bramkę, więc test failuje.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const CI_PATH = join(ROOT, '.github', 'workflows', 'ci.yml')
const OPERACJE_PATH = join(ROOT, 'docs', 'architecture', 'operacje.md')

function nazwyJobow() {
  const ci = YAML.parse(readFileSync(CI_PATH, 'utf8'))
  return Object.keys(ci.jobs ?? {}).sort()
}

// Wyciąga listę wymaganych checków z sekcji „Ustawienia repozytorium":
// bierze nazwy w backtickach oraz pozycje listy rozdzielone przecinkami.
function wymaganeChecki(dokument) {
  const start = dokument.indexOf('Ustawienia repozytorium')
  assert.ok(start !== -1, 'brak sekcji „Ustawienia repozytorium" w docs/architecture/operacje.md')
  const sekcja = dokument.slice(
    start,
    dokument.indexOf('## ', start + 1) === -1 ? undefined : dokument.indexOf('## ', start + 1),
  )
  const zBacktickow = [...sekcja.matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1])
  const zList = sekcja
    .split('\n')
    .filter((linia) => /^[\s]*[-*][\s]/.test(linia) && linia.includes(','))
    .flatMap((linia) =>
      linia
        .replace(/^[\s]*[-*][\s]*/, '')
        .split(',')
        .map((s) => s.replace(/`/g, '').trim())
        .filter((s) => /^[a-z0-9-]+$/.test(s)),
    )
  return [...new Set([...zBacktickow, ...zList])].sort()
}

test('lista wymaganych checków w operacje.md jest identyczna ze zbiorem jobów w ci.yml', () => {
  const dokument = readFileSync(OPERACJE_PATH, 'utf8')
  const checki = wymaganeChecki(dokument)
  assert.ok(
    checki.length > 0,
    'sekcja „Ustawienia repozytorium" nie zawiera żadnej listy checków — dopisz ją (D-08)',
  )
  assert.deepEqual(checki, nazwyJobow(), 'rozjazd: checki w docs a joby w ci.yml')
})
