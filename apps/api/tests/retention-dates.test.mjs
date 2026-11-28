import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const retention = require('../hooks/lib/retention.js')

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
