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
