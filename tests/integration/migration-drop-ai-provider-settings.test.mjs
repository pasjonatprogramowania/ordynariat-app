// #765 (ADR-0125): migracja 1751011200 usuwa kolekcję `ai_provider_settings` razem z zapisanym
// tokenem i niczego poza nią, a `down` odtwarza pustą kolekcję identyczną z pierwotną.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIGRATIONS_DIR = join(ROOT, 'apps', 'api', 'migrations')
const PB_BIN =
  process.env.PB_BIN || join(ROOT, process.platform === 'win32' ? 'pocketbase.exe' : 'pocketbase')

// node:sqlite w starszych wydaniach Node 22 wymaga flagi.
const DatabaseSync = await import('node:sqlite').then(
  (sqlite) => sqlite.DatabaseSync,
  () => null,
)
const SKIP = !existsSync(PB_BIN)
  ? 'brak binarki PocketBase (PB_BIN)'
  : DatabaseSync === null
    ? 'brak node:sqlite'
    : false

const NAME = 'ai_provider_settings'
const MIGRATION = '1751011200_drop_ai_provider_settings.js'
const files = readdirSync(MIGRATIONS_DIR)
  .filter((name) => /^\d+_.+\.js$/.test(name))
  .sort()

const migrate = (dataDir, migrationsDir, direction) => {
  // `down N` cofa N ostatnich migracji, więc cofamy tę razem ze wszystkimi późniejszymi.
  const steps = direction === 'down' ? [String(files.length - files.indexOf(MIGRATION))] : []
  const result = spawnSync(
    PB_BIN,
    ['migrate', direction, ...steps, '--dev=false', `--dir=${dataDir}`, `--migrationsDir=${migrationsDir}`],
    { encoding: 'utf8', input: direction === 'down' ? 'y\n' : '' },
  )
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /cancel/i)
}

const withDb = (dataDir, use) => {
  const db = new DatabaseSync(join(dataDir, 'data.db'))
  try {
    return use(db)
  } finally {
    db.close()
  }
}

const collections = (db) =>
  db
    .prepare('SELECT name FROM _collections ORDER BY name')
    .all()
    .map((row) => row.name)

// Definicja kolekcji do porównania stanu sprzed usunięcia ze stanem po `down`.
const definition = (db) => {
  const row = db
    .prepare(
      'SELECT type, listRule, viewRule, createRule, updateRule, deleteRule, indexes, fields FROM _collections WHERE name = ?',
    )
    .get(NAME)
  return { ...row, fields: JSON.parse(row.fields) }
}

test('usuwa kolekcję z tokenem i tylko ją; down odtwarza pusty schemat', { skip: SKIP }, () => {
  assert.ok(files.includes(MIGRATION), `brak migracji ${MIGRATION}`)
  mkdirSync(join(ROOT, '.tmp-tests'), { recursive: true })
  const work = mkdtempSync(join(ROOT, '.tmp-tests', 'ordynariat-drop-ai-'))
  const dataDir = join(work, 'dane')
  const olderDir = join(work, 'migracje')
  try {
    // Baza sprzed tej migracji, z zapisanym tokenem: tak wygląda serwer przed wdrożeniem.
    mkdirSync(olderDir)
    for (const name of files.slice(0, files.indexOf(MIGRATION))) {
      copyFileSync(join(MIGRATIONS_DIR, name), join(olderDir, name))
    }
    migrate(dataDir, olderDir, 'up')
    const before = withDb(dataDir, (db) => {
      db.prepare(`INSERT INTO ${NAME} (id, provider, api_token_enc) VALUES (?, ?, ?)`).run(
        'przyklad0000001',
        'cloudflare',
        'fikcyjny-szyfrogram',
      )
      return { names: collections(db), definition: definition(db) }
    })
    assert.ok(before.names.includes(NAME))

    migrate(dataDir, MIGRATIONS_DIR, 'up')
    withDb(dataDir, (db) => {
      assert.deepEqual(
        collections(db),
        before.names.filter((name) => name !== NAME),
      )
      const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(NAME)
      assert.equal(table, undefined, 'tabela z tokenem została w bazie')
    })

    migrate(dataDir, MIGRATIONS_DIR, 'down')
    withDb(dataDir, (db) => {
      assert.deepEqual(collections(db), before.names)
      assert.deepEqual(definition(db), before.definition)
      assert.equal(db.prepare(`SELECT count(*) AS n FROM ${NAME}`).get().n, 0)
    })

    migrate(dataDir, MIGRATIONS_DIR, 'up')
    assert.equal(withDb(dataDir, collections).includes(NAME), false, 'ponowny up')
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
})
