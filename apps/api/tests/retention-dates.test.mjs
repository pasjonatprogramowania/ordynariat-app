import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const retention = require('../hooks/lib/retention.js')

test('cleanupPushOutbox usuwa tylko wysłane wpisy starsze niż 30 dni', () => {
  let filter = ''
  let params = null
  const deleted = []
  globalThis.$app = {
    findRecordsByFilter(collection, f, _sort, _limit, _offset, queryParams) {
      assert.equal(collection, 'push_outbox')
      filter = f
      params = queryParams
      return [{ id: 'p1' }, { id: 'p2' }]
    },
    delete(record) {
      deleted.push(record.id)
    },
  }

  const count = retention.cleanupPushOutbox(Date.parse('2026-12-06T00:00:00.000Z'))

  assert.equal(count, 2)
  assert.match(filter, /sent_at != ""/)
  assert.match(filter, /sent_at < /)
  assert.ok(params?.cutoff)
  assert.equal(params.cutoff.includes('T'), false)
  assert.deepEqual(deleted, ['p1', 'p2'])
  delete globalThis.$app
})

test('cleanupExpiredChatPins porównuje daty w formacie PocketBase (spacja, nie T)', () => {
  let params = null
  globalThis.$app = {
    findRecordsByFilter(_collection, _filter, _sort, _limit, _offset, queryParams) {
      params = queryParams
      return []
    },
  }

  retention.cleanupExpiredChatPins(Date.parse('2026-11-27T21:00:00.000Z'))

  assert.ok(params?.now)
  assert.equal(params.now.includes('T'), false)
  delete globalThis.$app
})

test('cleanupChatPushOutbox kasuje wszystkie stare wpisy, a nie jedną porcję 500', () => {
  const old = '2026-12-01 10:00:00.000Z'
  const tables = {
    chat_push_outbox: [{ id: 'o1', created: old }],
    // 1201 starych, jeden nieusuwalny i jeden z dnia granicznego, ale po godzinie granicznej.
    idempotency_keys: [
      ...Array.from({ length: 1201 }, (_, i) => ({ id: `k${i}`, created: old })),
      { id: 'zablokowany', created: old },
      { id: 'swiezy', created: '2026-12-13 23:00:00.000Z' },
    ],
  }
  globalThis.$app = {
    findRecordsByFilter(collection, _filter, _sort, limit, _offset, { cutoff }) {
      return tables[collection].filter((r) => r.created < cutoff).slice(0, limit)
    },
    delete(record) {
      if (record.id === 'zablokowany') throw new Error('blokada')
      for (const name of Object.keys(tables)) tables[name] = tables[name].filter((r) => r !== record)
    },
  }

  const deleted = retention.cleanupChatPushOutbox(Date.parse('2026-12-20T12:00:00.000Z'))

  assert.equal(deleted, 1202)
  assert.deepEqual(tables.chat_push_outbox, [])
  assert.deepEqual(
    tables.idempotency_keys.map((r) => r.id),
    ['zablokowany', 'swiezy'],
  )
  delete globalThis.$app
})
