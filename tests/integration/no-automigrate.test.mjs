// #703: serwer testowy nie może dopisywać migracji do repo.
// Zmiana kolekcji przez API (PATCH /api/collections/<nazwa>) przy włączonym
// automigrate tworzy nowy plik w apps/api/migrations. Test pilnuje, że
// `serve` w _server.mjs ma --automigrate=false i że katalog migracji się nie zmienia.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureTestServer } from './_server.mjs'
import { superToken } from './_auth.mjs'

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps', 'api', 'migrations')

test('zmiana kolekcji przez API nie zapisuje migracji (#703)', async () => {
  // Niepusty env = własny serwer: test zmienia schemat, więc nie rusza instancji z PB_TEST_URL.
  const server = await ensureTestServer({ port: 8133, env: { TZ: 'UTC' } })
  after(() => server.cleanup())
  const base = server.base
  const token = await superToken(base)
  const api = async (method, path, body) => {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: { Authorization: token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const text = await r.text()
    return { status: r.status, body: text ? JSON.parse(text) : null }
  }

  const before = readdirSync(MIGRATIONS_DIR).sort()
  const collection = (await api('GET', '/api/collections/events')).body
  assert.ok(collection?.fields, 'brak kolekcji events')
  const selectField = collection.fields.find((field) => field.type === 'select' && field.values?.length)
  assert.ok(selectField, 'events nie ma pola select')
  const changedFields = collection.fields.map((field) =>
    field.name === selectField.name ? { ...field, values: [...field.values, `test-${Date.now()}`] } : field,
  )

  try {
    const patched = await api('PATCH', '/api/collections/events', { fields: changedFields })
    assert.equal(patched.status, 200, JSON.stringify(patched.body))
    assert.deepEqual(
      readdirSync(MIGRATIONS_DIR).sort(),
      before,
      'zmiana kolekcji zapisała plik w apps/api/migrations',
    )
  } finally {
    // Gdyby automigrate był włączony: usuń tylko plik, który powstał z tej zmiany.
    for (const file of readdirSync(MIGRATIONS_DIR)) {
      if (!before.includes(file) && /^\d+_updated_events\.js$/.test(file)) rmSync(join(MIGRATIONS_DIR, file))
    }
  }
})
