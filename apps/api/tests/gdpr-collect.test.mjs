import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const gdpr = require('../hooks/lib/gdpr.js')

test('gdpr.collect pobiera wszystkie strony, nie tylko pierwsze 500 rekordów', () => {
  const batches = {
    chat_messages: Array.from({ length: 1001 }, (_, index) => ({
      id: `m-${index}`,
      publicExport: () => ({ id: `m-${index}` }),
    })),
    chat_pins: [{ id: 'pin-1', publicExport: () => ({ id: 'pin-1' }) }],
    chat_room_prefs: [{ id: 'pref-1', publicExport: () => ({ id: 'pref-1' }) }],
    chat_attendance_entries: [{ id: 'entry-1', publicExport: () => ({ id: 'entry-1' }) }],
  }
  globalThis.$app = {
    findRecordsByFilter(collection, _filter, _sort, limit, offset) {
      return (batches[collection] || []).slice(offset, offset + limit)
    },
  }

  const collected = gdpr.collect('u-1')

  assert.equal(collected.chatMessages.length, 1001)
  assert.equal(collected.chatPins.length, 1)
  assert.equal(collected.chatRoomPrefs.length, 1)
  assert.equal(collected.chatAttendanceEntries.length, 1)
  delete globalThis.$app
})
