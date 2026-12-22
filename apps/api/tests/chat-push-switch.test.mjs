// ADR-0117 (#689): blokada tworzenia treści czatu w wyłączonej pielgrzymce,
// wybór odbiorców push z pominięciem grup z wyłączonym czatem i czyszczenie kolejki.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import lib from '../hooks/lib/groupFeatures.js'

const rec = (collection, fields = {}) => ({
  id: fields.id || `${collection}-${Math.random().toString(36).slice(2, 8)}`,
  collection: () => ({ name: collection }),
  get: (k) => fields[k],
  getString: (k) => (fields[k] === undefined ? '' : String(fields[k])),
  getBool: (k) => fields[k] === true,
  getStringSlice: (k) => fields[k] || [],
})

const makeApp = (seed = {}) => {
  const store = {}
  for (const [name, rows] of Object.entries(seed)) store[name] = rows
  const app = {
    calls: [],
    deleted: [],
    findRecordById(collection, id) {
      const row = (store[collection] || []).find((r) => String(r.id) === String(id))
      if (!row) throw new Error(`not found: ${collection}/${id}`)
      return rec(collection, row)
    },
    findRecordsByFilter(collection, filter, _sort, _limit, _offset, params = {}) {
      app.calls.push({ collection, filter, params })
      // Limit wyrażeń filtra PocketBase (domyślnie 200): łańcuch OR z listy id go przekracza.
      assert.ok((filter.match(/\|\|/g) || []).length <= 200, `filter expression limit: ${filter}`)
      const rows = store[collection] || []
      const pilgrimageOf = (id) => (store.pilgrimages || []).find((r) => r.id === id) || {}
      const groupOf = (id) => (store.groups || []).find((r) => r.id === id) || null
      const userOf = (id) => (store.users || []).find((r) => r.id === id) || null
      if (collection === 'users') {
        assert.ok(filter.includes('is_superadmin != true'))
        assert.ok(filter.includes('assigned_pilgrimage.chat_disabled = true'))
        assert.ok(filter.includes('guardian_group.pilgrimage.chat_disabled = true'))
        assert.ok(filter.includes('guardian_group.disabled_features:each ?= "chat"'))
        assert.ok(filter.includes('guardian_group = ""'))
        return rows
          .filter((r) => {
            if (r.is_superadmin === true) return false
            if (r.role === 'user') return pilgrimageOf(r.assigned_pilgrimage).chat_disabled === true
            if (r.role !== 'opiekun') return false
            if (r.guardian_group) {
              const g = groupOf(r.guardian_group)
              return (
                !!g &&
                (pilgrimageOf(g.pilgrimage).chat_disabled === true ||
                  (g.disabled_features || []).includes('chat'))
              )
            }
            return pilgrimageOf(r.assigned_pilgrimage).chat_disabled === true
          })
          .map((r) => rec(collection, r))
      }
      if (collection === 'participants') {
        assert.ok(filter.includes('status != "cancelled"'))
        assert.ok(filter.includes('user.role = "user"'))
        assert.ok(filter.includes('user.is_superadmin != true'))
        assert.ok(filter.includes('pilgrimage = user.assigned_pilgrimage'))
        assert.ok(filter.includes('group.disabled_features:each ?= "chat"'))
        return rows
          .filter((r) => {
            if (r.status === 'cancelled' || !r.user) return false
            const u = userOf(r.user)
            if (!u || u.role !== 'user' || u.is_superadmin === true) return false
            if (r.pilgrimage !== u.assigned_pilgrimage) return false
            const g = groupOf(r.group)
            return !!g && (g.disabled_features || []).includes('chat')
          })
          .map((r) => rec(collection, r))
      }
      if (collection === 'chat_rooms') {
        assert.equal(filter, 'pilgrimage = {:pg}')
        return rows.filter((r) => r.pilgrimage === params.pg).map((r) => rec(collection, r))
      }
      if (collection === 'chat_push_outbox') {
        assert.equal(filter, 'room = {:room} && sent_at = ""')
        return rows.filter((r) => r.room === params.room && !r.sent_at).map((r) => rec(collection, r))
      }
      throw new Error(`unexpected query: ${collection} ${filter}`)
    },
    delete(record) {
      const collection = record.collection().name
      const rows = store[collection] || []
      const idx = rows.findIndex((r) => String(r.id) === String(record.id))
      if (idx >= 0) rows.splice(idx, 1)
      app.deleted.push({ collection, id: record.id })
    },
  }
  return app
}

const loadGroupFeatureHooks = (app) => {
  const createRegistrations = []
  let pilgrimageUpdated = null
  const noop = () => {}
  const source = readFileSync(new URL('../hooks/groupFeatures.pb.js', import.meta.url), 'utf8')
  runInNewContext(source, {
    __hooks: '/hooks',
    $app: app,
    ForbiddenError: class ForbiddenError extends Error {},
    require: () => lib,
    onRecordsListRequest: noop,
    onRecordViewRequest: noop,
    onRecordCreateRequest: (handler, ...collections) => createRegistrations.push({ handler, collections }),
    onRecordUpdateRequest: noop,
    onRecordDeleteRequest: noop,
    onFileDownloadRequest: noop,
    onRealtimeSubscribeRequest: noop,
    onRecordEnrich: noop,
    onRecordAfterUpdateSuccess: (handler, collection) => {
      if (collection === 'pilgrimages') pilgrimageUpdated = handler
    },
  })
  return { createRegistrations, pilgrimageUpdated }
}

const chatSeed = {
  pilgrimages: [
    { id: 'pOff', chat_disabled: true },
    { id: 'pOn', chat_disabled: false },
  ],
  chat_rooms: [
    { id: 'rOff', pilgrimage: 'pOff', room_type: 'group' },
    { id: 'rOn', pilgrimage: 'pOn', room_type: 'group' },
  ],
  chat_polls: [
    { id: 'pollOff', room: 'rOff' },
    { id: 'pollOn', room: 'rOn' },
  ],
  chat_messages: [
    { id: 'msgOff', room: 'rOff' },
    { id: 'msgOn', room: 'rOn' },
  ],
  chat_attendance_checks: [
    { id: 'checkOff', room: 'rOff', pilgrimage: 'pOff' },
    { id: 'checkOn', room: 'rOn', pilgrimage: 'pOn' },
  ],
}

test('isChatCreateBlocked: wszystkie 9 kolekcji rozwiązuje przez rekord lub pokój', () => {
  assert.equal(lib.CHAT_CREATE_COLLECTIONS.length, 9)
  const app = makeApp(chatSeed)
  const cases = [
    ['chat_rooms', { pilgrimage: 'pOff' }, { pilgrimage: 'pOn' }],
    ['chat_messages', { room: 'rOff' }, { room: 'rOn' }],
    ['chat_polls', { room: 'rOff' }, { room: 'rOn' }],
    ['chat_poll_votes', { poll: 'pollOff' }, { poll: 'pollOn' }],
    ['chat_reactions', { message: 'msgOff' }, { message: 'msgOn' }],
    ['chat_pins', { room: 'rOff' }, { room: 'rOn' }],
    ['chat_attendance_checks', { room: 'rOff' }, { room: 'rOn' }],
    ['chat_attendance_entries', { room: 'rOff' }, { room: 'rOn' }],
    ['chat_mention_groups', { room: 'rOff' }, { room: 'rOn' }],
  ]
  for (const [collection, offFields, onFields] of cases) {
    assert.equal(
      lib.isChatCreateBlocked(app, collection, rec(collection, offFields)),
      true,
      `${collection} w pielgrzymce z wyłączonym czatem`,
    )
    assert.equal(
      lib.isChatCreateBlocked(app, collection, rec(collection, onFields)),
      false,
      `${collection} w pielgrzymce z włączonym czatem`,
    )
  }
  assert.equal(
    lib.isChatCreateBlocked(app, 'chat_messages', rec('chat_messages', { room: 'rOff', pilgrimage: 'pOn' })),
    true,
    'pokój ma pierwszeństwo przed polem pilgrimage',
  )
  assert.equal(
    lib.isChatCreateBlocked(
      app,
      'chat_attendance_entries',
      rec('chat_attendance_entries', { check: 'checkOff' }),
    ),
    true,
    'wpis obecności bez pokoju znajduje pielgrzymkę przez sprawdzenie',
  )
  assert.equal(
    lib.isChatCreateBlocked(
      app,
      'chat_messages',
      rec('chat_messages', { room: 'missing', pilgrimage: 'pOff' }),
    ),
    true,
    'brak pokoju wraca do pola pilgrimage',
  )
})

test('isChatCreateBlocked: brak rekordu, nieznana kolekcja i błąd odczytu = dozwolone', () => {
  const app = makeApp(chatSeed)
  assert.equal(lib.isChatCreateBlocked(app, 'chat_messages', null), false)
  assert.equal(
    lib.isChatCreateBlocked(app, 'chat_user_keys', rec('chat_user_keys', { pilgrimage: 'pOff' })),
    false,
  )
  assert.equal(
    lib.isChatCreateBlocked(app, 'chat_poll_votes', rec('chat_poll_votes', { poll: 'missing' })),
    false,
  )
  assert.equal(
    lib.isChatCreateBlocked(app, 'chat_reactions', rec('chat_reactions', { message: 'missing' })),
    false,
  )
})

test('groupFeatures.pb.js: onRecordCreateRequest blokuje treść czatu także superadminowi', () => {
  const app = makeApp(chatSeed)
  const { createRegistrations } = loadGroupFeatureHooks(app)
  const collections = new Set(createRegistrations.flatMap((r) => r.collections))
  for (const name of lib.CHAT_CREATE_COLLECTIONS) {
    assert.ok(collections.has(name), `brak hooka onRecordCreateRequest dla ${name}`)
  }
  const event = {
    collection: { name: 'chat_messages' },
    record: rec('chat_messages', { room: 'rOff' }),
    auth: null,
    requestInfo: () => ({ auth: null, query: {} }),
    next: () => {},
  }
  let message = ''
  for (const registration of createRegistrations) {
    if (!registration.collections.includes('chat_messages')) continue
    try {
      registration.handler(event)
    } catch (err) {
      if (err && err.message) message = err.message
    }
  }
  assert.equal(message, lib.CHAT_OFF_MESSAGE)
})

test('chatOffRecipientIds: pomija osobę przypisaną do wyłączonej pielgrzymki mimo zapisu w innej', () => {
  const app = makeApp({
    pilgrimages: [
      { id: 'pOff', chat_disabled: true },
      { id: 'pOn', chat_disabled: false },
    ],
    groups: [
      { id: 'gOff', pilgrimage: 'pOn', disabled_features: ['chat'] },
      { id: 'gGuardOffPg', pilgrimage: 'pOff', disabled_features: [] },
    ],
    participants: [
      { user: 'uDual', pilgrimage: 'pOn', group: '', status: 'confirmed' },
      { user: 'uGroupOff', pilgrimage: 'pOn', group: 'gOff', status: 'confirmed' },
      { user: 'uCancelled', pilgrimage: 'pOn', group: 'gOff', status: 'cancelled' },
    ],
    users: [
      { id: 'uDual', role: 'user', assigned_pilgrimage: 'pOff' },
      { id: 'uGroupOff', role: 'user', assigned_pilgrimage: 'pOn' },
      { id: 'guardOffGroup', role: 'opiekun', guardian_group: 'gOff', assigned_pilgrimage: 'pOn' },
      { id: 'guardOffPg', role: 'opiekun', guardian_group: 'gGuardOffPg', assigned_pilgrimage: 'pOn' },
      { id: 'guardGroupOn', role: 'opiekun', guardian_group: 'gOnGuard', assigned_pilgrimage: 'pOff' },
      { id: 'adminOffPg', role: 'admin', assigned_pilgrimage: 'pOff' },
      { id: 'uOn', role: 'user', assigned_pilgrimage: 'pOn' },
    ],
  })
  const off = lib.chatOffRecipientIds(app, 'pOn')
  assert.deepEqual(Object.keys(off).sort(), ['guardOffGroup', 'guardOffPg', 'uDual', 'uGroupOff'])
  assert.equal(off.guardGroupOn, undefined, 'opiekun z grupą w włączonej pielgrzymce nie jest wykluczony')
  assert.equal(off.adminOffPg, undefined, 'admin bez wykluczeń')
  assert.equal(off.uOn, undefined, 'osoba z włączonym czatem dostaje push')
  assert.equal(off.uCancelled, undefined, 'anulowany zapis nie jest odbiorcą')
})

test('chatOffRecipientIds: dwa zapytania relacyjne na wiadomość', () => {
  const participants = []
  const users = []
  for (let i = 0; i < 40; i++) {
    participants.push({ user: `u${i}`, pilgrimage: 'pOn', group: 'gOff', status: 'confirmed' })
    users.push({ id: `u${i}`, role: 'user', assigned_pilgrimage: 'pOff' })
  }
  const app = makeApp({
    pilgrimages: [{ id: 'pOff', chat_disabled: true }],
    groups: [{ id: 'gOff', pilgrimage: 'pOn', disabled_features: ['chat'] }],
    participants,
    users,
  })
  assert.equal(Object.keys(lib.chatOffRecipientIds(app, 'pOn')).length, 40)
  assert.equal(app.calls.filter((c) => c.collection === 'users').length, 1)
  assert.equal(app.calls.filter((c) => c.collection === 'participants').length, 1)
  assert.equal(app.calls.filter((c) => c.collection === 'groups').length, 0)
  assert.equal(app.calls.filter((c) => c.collection === 'pilgrimages').length, 0)
})

test('chatOffRecipientIds: bez wyłączonego czatu też kończy na dwóch zapytaniach', () => {
  const app = makeApp({
    pilgrimages: [{ id: 'pOn', chat_disabled: false }],
    groups: [{ id: 'gOn', pilgrimage: 'pOn', disabled_features: [] }],
  })
  assert.deepEqual(lib.chatOffRecipientIds(app, 'pOn'), {})
  assert.equal(app.calls.filter((c) => c.collection === 'users').length, 1)
  assert.equal(app.calls.filter((c) => c.collection === 'participants').length, 1)
  const calls = app.calls.length
  assert.deepEqual(lib.chatOffRecipientIds(app, ''), {})
  assert.equal(app.calls.length, calls, 'pusty id pielgrzymki nie odpytuje bazy')
})

test('chatOffRecipientIds: grupa z wyłączonym czatem w innej pielgrzymce nie wyklucza osoby przypisanej do włączonej', () => {
  const app = makeApp({
    pilgrimages: [
      { id: 'pOn', chat_disabled: false },
      { id: 'pOther', chat_disabled: false },
    ],
    groups: [{ id: 'gOtherOff', pilgrimage: 'pOther', disabled_features: ['chat'] }],
    participants: [
      { user: 'uDual', pilgrimage: 'pOn', group: '', status: 'confirmed' },
      { user: 'uDual', pilgrimage: 'pOther', group: 'gOtherOff', status: 'confirmed' },
      { user: 'uGroupOff', pilgrimage: 'pOther', group: 'gOtherOff', status: 'confirmed' },
    ],
    users: [
      { id: 'uDual', role: 'user', assigned_pilgrimage: 'pOn' },
      { id: 'uGroupOff', role: 'user', assigned_pilgrimage: 'pOther' },
    ],
  })
  const off = lib.chatOffRecipientIds(app, 'pOn')
  assert.equal(off.uDual, undefined, 'zapis w grupie innej pielgrzymki nie wyklucza push')
  assert.equal(off.uGroupOff, true, 'zapis w grupie z wyłączonym czatem własnej pielgrzymki wyklucza')
})

test('chatOffRecipientIds: ponad 200 grup z wyłączonym czatem nie przekracza limitu filtrów', () => {
  const groups = []
  const participants = []
  const users = []
  for (let i = 0; i < 250; i++) {
    groups.push({ id: `g${i}`, pilgrimage: 'pOn', disabled_features: ['chat'] })
    participants.push({ user: `u${i}`, pilgrimage: 'pOn', group: `g${i}`, status: 'confirmed' })
    users.push({ id: `u${i}`, role: 'user', assigned_pilgrimage: 'pOn' })
  }
  const app = makeApp({
    pilgrimages: [{ id: 'pOn', chat_disabled: false }],
    groups,
    participants,
    users,
  })
  assert.equal(Object.keys(lib.chatOffRecipientIds(app, 'pOn')).length, 250, 'wszystkie 250 osób wykluczone')
  assert.equal(app.calls.length, 2, 'dwa zapytania relacyjne, bez listy id')
})

test('chatOffRecipientIds: błąd odczytu = brak wykluczeń', () => {
  const app = makeApp({})
  app.findRecordsByFilter = () => {
    throw new Error('db error')
  }
  assert.deepEqual(lib.chatOffRecipientIds(app, 'pOn'), {})
})

test('deleteUnsentChatPushForPilgrimage: kasuje tylko niewysłane wpisy pokoi pielgrzymki', () => {
  const seed = {
    chat_rooms: [
      { id: 'r1', pilgrimage: 'p1' },
      { id: 'r2', pilgrimage: 'p1' },
      { id: 'r3', pilgrimage: 'p2' },
    ],
    chat_push_outbox: [
      { id: 'o1', room: 'r1', sent_at: '' },
      { id: 'o2', room: 'r1', sent_at: '2026-12-20 10:00:00.000Z' },
      { id: 'o3', room: 'r2', sent_at: '' },
      { id: 'o4', room: 'r3', sent_at: '' },
    ],
  }
  const app = makeApp(seed)
  const count = lib.deleteUnsentChatPushForPilgrimage(app, 'p1')
  assert.equal(count, 2)
  assert.deepEqual(seed.chat_push_outbox.map((r) => r.id).sort(), ['o2', 'o4'])
  assert.deepEqual(app.deleted.map((d) => d.id).sort(), ['o1', 'o3'])
})

test('deleteUnsentChatPushForPilgrimage: błąd zapytania nie przerywa czyszczenia', () => {
  const app = makeApp({})
  app.findRecordsByFilter = () => {
    throw new Error('db error')
  }
  assert.equal(lib.deleteUnsentChatPushForPilgrimage(app, 'p1'), 0)
})

test('groupFeatures.pb.js: wyłączenie czatu po e.next czyści kolejkę i nie rzuca przy błędzie', () => {
  const seed = {
    chat_rooms: [{ id: 'r1', pilgrimage: 'p1' }],
    chat_push_outbox: [
      { id: 'o1', room: 'r1', sent_at: '' },
      { id: 'o2', room: 'r1', sent_at: '2026-12-20 10:00:00.000Z' },
    ],
  }
  const app = makeApp(seed)
  const { pilgrimageUpdated } = loadGroupFeatureHooks(app)
  assert.equal(typeof pilgrimageUpdated, 'function')
  const updated = rec('pilgrimages', { id: 'p1', chat_disabled: true })
  const original = rec('pilgrimages', { id: 'p1', chat_disabled: false })
  updated.original = () => original
  const order = []
  pilgrimageUpdated({ record: updated, next: () => order.push('next') })
  assert.deepEqual(order, ['next'])
  assert.deepEqual(
    seed.chat_push_outbox.map((r) => r.id),
    ['o2'],
  )

  const alreadyOff = rec('pilgrimages', { id: 'p1', chat_disabled: true })
  alreadyOff.original = () => rec('pilgrimages', { id: 'p1', chat_disabled: true })
  const freshSeed = {
    chat_rooms: [{ id: 'r2', pilgrimage: 'p1' }],
    chat_push_outbox: [{ id: 'o3', room: 'r2', sent_at: '' }],
  }
  const secondApp = makeApp(freshSeed)
  const { pilgrimageUpdated: secondUpdated } = loadGroupFeatureHooks(secondApp)
  secondUpdated({ record: alreadyOff, next: () => {} })
  assert.deepEqual(secondApp.deleted, [])

  const brokenApp = makeApp(seed)
  brokenApp.findRecordsByFilter = () => {
    throw new Error('db error')
  }
  const { pilgrimageUpdated: brokenUpdated } = loadGroupFeatureHooks(brokenApp)
  assert.doesNotThrow(() => brokenUpdated({ record: updated, next: () => {} }))
})
