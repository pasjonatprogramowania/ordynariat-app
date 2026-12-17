// ADR-0101 (#577): migracja 1751010500 usuwa akcje zgód ze słownika
// `access_logs.action`, a `down` je przywraca. Test działa na własnym,
// czystym katalogu danych w `.tmp-tests` (Windows + PocketBase nie otwiera
// bazy w katalogu systemowym). Bez binarki PocketBase test jest pomijany.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIGRATIONS_DIR = join(ROOT, 'apps', 'api', 'migrations')
const PB_BIN =
  process.env.PB_BIN || join(ROOT, process.platform === 'win32' ? 'pocketbase.exe' : 'pocketbase')
const HAS_PB = existsSync(PB_BIN)

// node:sqlite jest eksperymentalne i w starszych wydaniach Node 22 wymaga flagi.
let DatabaseSync = null
try {
  ;({ DatabaseSync } = await import('node:sqlite'))
} catch {
  DatabaseSync = null
}
const SKIP = !HAS_PB ? 'brak binarki PocketBase (PB_BIN)' : DatabaseSync === null ? 'brak node:sqlite' : false

const REMOVED = ['export_consents', 'create_consent']
const MIGRATION = '1751010500_remove_consent_audit_actions.js'
// `migrate down N` cofa N ostatnich migracji. Po tej migracji mogą dojść kolejne, więc
// cofamy ją razem ze wszystkimi późniejszymi (sortowanie po nazwie jak w PocketBase).
const migrationFiles = readdirSync(MIGRATIONS_DIR)
  .filter((name) => /^\d+_.+\.js$/.test(name))
  .sort()
const DOWN_STEPS = migrationFiles.length - migrationFiles.indexOf(MIGRATION)

function migrate(dataDir, direction) {
  const args = ['migrate', direction]
  if (direction === 'down') args.push(String(DOWN_STEPS))
  args.push('--dev=false', `--dir=${dataDir}`, `--migrationsDir=${MIGRATIONS_DIR}`)
  // `migrate down` pyta o potwierdzenie (Yes/No, domyślnie No). Pusty stdin = anulowanie
  // z kodem 0 i bez cofnięcia migracji, więc odpowiadamy `y` i sprawdzamy, że nie anulowano.
  const result = spawnSync(PB_BIN, args, { encoding: 'utf8', input: direction === 'down' ? 'y\n' : '' })
  const output = `${PB_BIN} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`
  assert.equal(result.status, 0, output)
  assert.ok(!/cancel/i.test(`${result.stdout}${result.stderr}`), output)
}

const readActions = (dataDir) => {
  const db = new DatabaseSync(join(dataDir, 'data.db'))
  try {
    const row = db.prepare("SELECT fields FROM _collections WHERE name = 'access_logs'").get()
    assert.ok(row, 'brak kolekcji access_logs w bazie')
    const fields = JSON.parse(String(row.fields))
    const action = fields.find((field) => field.name === 'action')
    assert.ok(action, 'brak pola action')
    return action.values ?? []
  } finally {
    db.close()
  }
}

test('migracja akcji zgód: up usuwa, down przywraca, ponowny up jest idempotentny', { skip: SKIP }, () => {
  mkdirSync(join(ROOT, '.tmp-tests'), { recursive: true })
  const dataDir = mkdtempSync(join(ROOT, '.tmp-tests', 'ordynariat-migration-'))
  try {
    migrate(dataDir, 'up')
    const afterUp = readActions(dataDir)
    for (const value of REMOVED) assert.ok(!afterUp.includes(value), `up nie usunął ${value}`)
    assert.ok(afterUp.includes('request_deletion'), 'up usunął niezwiązaną akcję')

    migrate(dataDir, 'down')
    const afterDown = readActions(dataDir)
    for (const value of REMOVED) assert.ok(afterDown.includes(value), `down nie przywrócił ${value}`)

    migrate(dataDir, 'up')
    const afterSecondUp = readActions(dataDir)
    for (const value of REMOVED) assert.ok(!afterSecondUp.includes(value), `ponowny up: ${value}`)
  } finally {
    rmSync(dataDir, { recursive: true, force: true })
  }
})
