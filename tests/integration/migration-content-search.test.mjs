// #802: migracja 1751011100 uzupełnia `search_text` i `content_length` w istniejących
// rekordach i nie zmienia `updated`. Bez binarki PocketBase test jest pomijany.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PB_BIN, sh } from './_server.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MIGRATION = '1751011100_content_search_backfill.js'

// node:sqlite w starszych wydaniach Node 22 wymaga flagi.
const { DatabaseSync } = await import('node:sqlite').catch(() => ({ DatabaseSync: null }))
const skip = !existsSync(PB_BIN)
  ? 'brak binarki PocketBase (PB_BIN)'
  : !DatabaseSync
    ? 'brak node:sqlite'
    : false

const migrateUp = (dir) =>
  sh(PB_BIN, [
    'migrate',
    'up',
    '--dev=false',
    `--dir=${dir}`,
    `--migrationsDir=${join(ROOT, 'apps', 'api', 'migrations')}`,
  ])

const withDb = (dir, run) => {
  const db = new DatabaseSync(join(dir, 'data.db'))
  try {
    return run(db)
  } finally {
    db.close()
  }
}

test('migracja content_search: uzupełnia stare rekordy i nie zmienia daty edycji', { skip }, () => {
  mkdirSync(join(ROOT, '.tmp-tests'), { recursive: true })
  const dir = mkdtempSync(join(ROOT, '.tmp-tests', 'ordynariat-content-search-'))
  const updated = '2026-01-02 03:04:05.000Z'
  try {
    migrateUp(dir)
    // Stan sprzed migracji: rekordy z panelu bez pól wyszukiwania.
    withDb(dir, (db) => {
      db.prepare('DELETE FROM _migrations WHERE file = ?').run(MIGRATION)
      db.prepare('INSERT INTO songs (id, title, tags, lines, updated) VALUES (?, ?, ?, ?, ?)').run(
        'song00000000001',
        'Łąka',
        '["Świt"]',
        '[{"text":"Cichy strumień","chords":"D"}]',
        updated,
      )
      db.prepare('INSERT INTO prayers (id, title, body, updated) VALUES (?, ?, ?, ?)').run(
        'prayer000000001',
        'Wieczorna',
        'Zażółć gęślą',
        updated,
      )
    })
    migrateUp(dir)
    const read = (table) =>
      withDb(dir, (db) => ({
        ...db.prepare(`SELECT search_text, content_length, updated FROM ${table}`).get(),
      }))
    assert.deepEqual(read('songs'), { search_text: 'laka swit cichy strumien', content_length: 14, updated })
    assert.deepEqual(read('prayers'), {
      search_text: 'wieczorna zazolc gesla',
      content_length: 12,
      updated,
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
