// #525 / ADR-0063: kaskada danych czatu przy twardym usunięciu uczestnika.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const cascade = require('../hooks/lib/participantChatCascade.js')

class FakeRecord {
  constructor(collection, data = {}) {
    this.collection = typeof collection === 'string' ? collection : collection.name
    this.data = { id: `${this.collection}-${Math.random()}`, ...data }
  }
  get(name) {
    return this.data[name]
  }
  set(name, value) {
    this.data[name] = value
  }
}

function fakeApp(seed) {
  const store = {}
  for (const [name, rows] of Object.entries(seed)) {
    store[name] = rows.map((row) => new FakeRecord(name, row))
  }
  store.chat_message_archive = store.chat_message_archive || []
  const findCollectionByNameOrId = (name) => ({ name })
  const findRecordById = (name, id) => {
    const row = store[name].find((r) => r.get('id') === id)
    if (!row) throw new Error(`not found: ${name}/${id}`)
    return row
  }
  const byField = (rows, field, expected) =>
    rows.filter((r) => String(r.get(field) || '') === String(expected))
  return {
    store,
    findCollectionByNameOrId,
    findRecordById,
    findRecordsByFilter(name, filter, _sort, _limit, _offset, params = {}) {
      const rows = store[name] || []
      if (filter === 'author = {:user}') return byField(rows, 'author', params.user)
      if (filter === 'user = {:user}') return byField(rows, 'user', params.user)
      if (filter === 'created_by = {:user}') return byField(rows, 'created_by', params.user)
      if (filter === 'message = {:id}') return byField(rows, 'message', params.id)
      if (filter === 'poll = {:id}') return byField(rows, 'poll', params.id)
      if (filter === 'reply_to = {:id} && reply_preview != ""') {
        return byField(rows, 'reply_to', params.id).filter((r) => String(r.get('reply_preview') || '') !== '')
      }
      throw new Error(`nieoczekiwany filtr: ${filter}`)
    },
    save(record) {
      if (record.collection === 'chat_message_archive') store.chat_message_archive.push(record)
      else if (!store[record.collection].includes(record)) store[record.collection].push(record)
    },
    saveNoValidate(record) {
      this.save(record)
    },
    delete(record) {
      const rows = store[record.collection] || []
      const index = rows.indexOf(record)
      if (index >= 0) rows.splice(index, 1)
    },
  }
}

function seedApp() {
  return fakeApp({
    users: [{ id: 'u1' }, { id: 'u2' }, { id: 'admin' }],
    chat_messages: [
      {
        id: 'm1',
        author: 'u1',
        type: 'text',
        body: 'stara jawna tresc',
        ciphertext: 'CIPHER-1',
        iv: 'IV-1',
        key_version: 2,
        poll: 'p1',
        link_urls: ['https://example.org'],
        reply_preview: 'podglad',
      },
      { id: 'mPoll', author: 'u1', type: 'poll', body: 'Kawa czy herbata?', poll: 'p1' },
      {
        id: 'mSystem',
        author: 'u1',
        type: 'system',
        system_kind: 'history_shared',
        body: 'Jan udostepnil historie',
      },
      {
        id: 'mReply',
        author: 'u2',
        type: 'text',
        body: 'Odpowiedz',
        reply_to: 'm1',
        reply_preview: 'cytat rodzica',
      },
      { id: 'mOther', author: 'u2', type: 'text', ciphertext: 'KEEP-CIPHER' },
    ],
    chat_polls: [
      { id: 'p1', author: 'u1', question: 'Pytanie', options: [{ id: 'o1' }], closes_at: '' },
      { id: 'p2', author: 'u1', question: 'Druga ankieta', options: [{ id: 'o1' }], closes_at: '' },
      { id: 'p3', author: 'u2', question: 'Cudza ankieta', options: [{ id: 'o1' }], closes_at: '' },
    ],
    chat_poll_votes: [
      { id: 'v1', poll: 'p1', user: 'u1', option_id: 'o1' },
      { id: 'v2', poll: 'p1', user: 'u2', option_id: 'o1' },
      { id: 'v3', poll: 'p3', user: 'u1', option_id: 'o1' },
      { id: 'v4', poll: 'p3', user: 'u2', option_id: 'o1' },
    ],
    chat_reactions: [
      { id: 're1', message: 'mOther', user: 'u1', emoji: '🙏' },
      { id: 're2', message: 'm1', user: 'u2', emoji: '🙏' },
    ],
    chat_pins: [
      { id: 'pinMsg', message: 'm1', author: 'u2', body: 'przypieta wiadomosc u1' },
      { id: 'pinU1', message: 'mOther', author: 'u1', body: 'pin autora u1' },
      { id: 'pinU2', message: 'mOther', author: 'u2', body: 'pin innego' },
    ],
    chat_push_outbox: [
      { id: 'o1', message: 'm1', user: 'u2', cipher_preview: {} },
      { id: 'o2', message: 'mOther', user: 'u2', cipher_preview: {} },
    ],
    chat_attendance_checks: [
      { id: 'ac1', created_by: 'u1' },
      { id: 'ac2', created_by: 'u2' },
    ],
    chat_attendance_tokens: [
      { id: 'at1', check: 'ac1', created_by: 'u1' },
      { id: 'at2', check: 'ac2', created_by: 'u2' },
    ],
    chat_attendance_entries: [
      { id: 'ae1', check: 'ac1', user: 'u1' },
      { id: 'ae2', check: 'ac2', user: 'u2' },
    ],
    chat_message_archive: [],
  })
}

test('cascadeUserChatData tworzy nagrobki i archiwum oraz usuwa dane czatu autora', () => {
  globalThis.Record = FakeRecord
  const now = '2026-12-15T10:00:00.000Z'
  const app = seedApp()
  const byId = (col, id) => app.store[col].find((r) => r.get('id') === id)
  const ids = (col) => app.store[col].map((r) => r.get('id')).sort()

  cascade.cascadeUserChatData(app, 'u1', 'admin', now)

  // ADR-0063: szyfrogram trafia do archiwum, wiadomosc zostaje jako nagrobek.
  assert.equal(app.store.chat_message_archive.length, 1)
  const archive = app.store.chat_message_archive[0]
  assert.equal(archive.get('message'), 'm1')
  assert.equal(archive.get('ciphertext'), 'CIPHER-1')
  assert.equal(archive.get('iv'), 'IV-1')
  assert.equal(archive.get('key_version'), 2)

  const m1 = byId('chat_messages', 'm1')
  assert.equal(m1.get('deleted_at'), now)
  assert.equal(m1.get('deleted_by'), 'admin')
  assert.equal(m1.get('body'), '')
  assert.equal(m1.get('ciphertext'), '')
  assert.equal(m1.get('iv'), '')
  assert.deepEqual(m1.get('link_urls'), [])
  assert.equal(m1.get('reply_preview'), '')

  const mPoll = byId('chat_messages', 'mPoll')
  assert.equal(mPoll.get('deleted_at'), now)
  assert.equal(mPoll.get('body'), '')

  // Wiadomosci systemowych nie kasujemy ani nie zamieniamy w nagrobek.
  const mSystem = byId('chat_messages', 'mSystem')
  assert.equal(mSystem.get('deleted_at'), undefined)
  assert.equal(mSystem.get('body'), 'Jan udostepnil historie')

  // Kopia cytatu w odpowiedzi na usunieta wiadomosc znika; cudza wiadomosc zostaje.
  const mReply = byId('chat_messages', 'mReply')
  assert.equal(mReply.get('reply_preview'), '')
  assert.equal(mReply.get('body'), 'Odpowiedz')
  assert.equal(byId('chat_messages', 'mOther').get('ciphertext'), 'KEEP-CIPHER')

  // Ankiety autora i glosy znikaja; cudza ankieta z glosem innego zostaje.
  assert.deepEqual(ids('chat_polls'), ['p3'])
  assert.deepEqual(ids('chat_poll_votes'), ['v4'])
  assert.deepEqual(ids('chat_reactions'), ['re2'])
  assert.deepEqual(ids('chat_pins'), ['pinU2'])
  assert.deepEqual(ids('chat_push_outbox'), ['o2'])
  assert.deepEqual(ids('chat_attendance_checks'), ['ac2'])
  assert.deepEqual(ids('chat_attendance_tokens'), ['at2'])
  assert.deepEqual(ids('chat_attendance_entries'), ['ae2'])
  delete globalThis.Record
})

test('cascadeUserChatData nie ustawia deleted_by na relacje spoza users', () => {
  globalThis.Record = FakeRecord
  const app = seedApp()
  cascade.cascadeUserChatData(app, 'u1', 'superuser-bez-rekordu', '2026-12-15T10:00:00.000Z')
  const m1 = app.store.chat_messages.find((r) => r.get('id') === 'm1')
  assert.equal(m1.get('deleted_by'), '')
  delete globalThis.Record
})
