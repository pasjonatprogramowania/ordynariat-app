// Rotacja PB_ENCRYPTION_KEY (#697): dokumentacja podaje klucz o długości, którą
// przyjmuje entrypoint, a skrypt przeszyfrowuje ustawienia bez utraty danych.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const ROOT = join(import.meta.dirname, '..', '..')
const SCRIPT = join(ROOT, 'infra/scripts/rotate-pb-encryption-key.mjs')
const OLD = 'a'.repeat(32)
const NEW = 'b'.repeat(32)
const SETTINGS = JSON.stringify({ meta: { appName: 'Zażółć' }, smtp: { password: 'przykład' } })

test('dokumentacja generuje klucz o długości wymaganej przez entrypoint', () => {
  const entrypoint = readFileSync(join(ROOT, 'apps/api/docker-entrypoint.sh'), 'utf8')
  const required = Number(entrypoint.match(/\$\{#PB_ENCRYPTION_KEY\} -ne (\d+)/)?.[1])
  for (const file of [
    'docs/architecture/sekrety.md',
    'infra/docker/README.md',
    'CONTRIBUTING.md',
    'docs/backlog/epiki/E1-fundament-backend.md',
    'docs/backlog/epiki/E8-bezpieczenstwo-dane.md',
  ]) {
    const text = readFileSync(join(ROOT, file), 'utf8')
    const command = text.match(
      /PB_ENCRYPTION_KEY[^\n]*(?:\n[^\n]+)?openssl rand -hex (\d+)|openssl rand -hex (\d+)` dla `PB_ENC/,
    )
    assert.equal(2 * Number(command?.[1] ?? command?.[2]), required, file)
    assert.doesNotMatch(text, /PB_ENCRYPTION_KEY[^\n]*openssl rand -base64/, file)
  }
})

/** Szyfrogram w formacie PocketBase, niezależnie od kodu skryptu. */
function pocketBaseEncrypt(text, key) {
  const nonce = Buffer.alloc(12, 7)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  return Buffer.concat([nonce, cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString(
    'base64',
  )
}

function pocketBaseDecrypt(value, key) {
  const data = Buffer.from(value, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
  decipher.setAuthTag(data.subarray(-16))
  return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString('utf8')
}

function withDatabase(value, run) {
  const dir = mkdtempSync(join(tmpdir(), 'ordynariat-key-'))
  const file = join(dir, 'data.db')
  const query = (sql, ...args) => {
    const db = new DatabaseSync(file)
    try {
      return db.prepare(sql).all(...args)
    } finally {
      db.close()
    }
  }
  try {
    query('CREATE TABLE _params (id TEXT PRIMARY KEY, value TEXT)')
    query("INSERT INTO _params VALUES ('settings', ?), ('inny', 'bez zmian')", value)
    const rotate = (from, to) =>
      spawnSync(process.execPath, [SCRIPT], {
        encoding: 'utf8',
        env: { ...process.env, PB_ENCRYPTION_KEY: from, PB_ENCRYPTION_KEY_NEW: to, PB_DB: file },
      })
    run(rotate, () => query('SELECT value FROM _params ORDER BY id').map((row) => row.value))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('rotacja i wycofanie zachowują ustawienia oraz resztę bazy', () => {
  withDatabase(pocketBaseEncrypt(SETTINGS, OLD), (rotate, values) => {
    assert.equal(rotate(OLD, NEW).status, 0)
    assert.equal(pocketBaseDecrypt(values()[1], NEW), SETTINGS)
    assert.equal(values()[0], 'bez zmian')
    assert.equal(rotate(OLD, NEW).status, 1, 'stary klucz już nie pasuje')
    assert.equal(rotate(NEW, OLD).status, 0, 'wycofanie')
    assert.equal(pocketBaseDecrypt(values()[1], OLD), SETTINGS)
  })
})

test('zły klucz, zła długość i niezaszyfrowane ustawienia nie zmieniają bazy', () => {
  for (const [value, from, to] of [
    [pocketBaseEncrypt(SETTINGS, OLD), 'c'.repeat(32), NEW],
    [pocketBaseEncrypt(SETTINGS, OLD), OLD, 'za-krótki'],
    [pocketBaseEncrypt(SETTINGS, OLD), OLD, OLD],
    [SETTINGS, OLD, NEW],
  ]) {
    withDatabase(value, (rotate, values) => {
      const before = values()
      const result = rotate(from, to)
      assert.equal(result.status, 1)
      assert.match(result.stderr, /BŁĄD: .*Baza bez zmian/)
      assert.ok(
        !result.stderr.includes(from) && !result.stderr.includes('przykład'),
        'komunikat bez sekretów',
      )
      assert.deepEqual(values(), before)
    })
  }
})
