// Issue #582 / ADR-0104: pokój czatu dla wielu grup.
// - `roomGroupIds` czyta `groups`, a gdy puste - stare `group`;
// - członkostwo E2EE to unia grup pokoju (uczestnicy, opiekunowie, admini);
// - odejście grupy z pokoju wymaga rotacji klucza;
// - sztab pokoju wielogrupowego: opiekun każdej z grup, nie obcej.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const helpers = require('../hooks/lib/chatHelpers.js')
const e2ee = require('../hooks/lib/chatE2ee.js')

class FakeRecord {
  constructor(collection, data = {}) {
    this.collection = collection
    this.data = { id: `${collection}-${Math.random()}`, ...data }
    this.id = this.data.id
  }
  get(name) {
    return this.data[name]
  }
  set(name, value) {
    this.data[name] = value
  }
  getString(name) {
    const value = this.data[name]
    if (Array.isArray(value)) return value.join(',')
    return value === undefined || value === null ? '' : String(value)
  }
}

function fakeApp(seed) {
  const store = {}
  for (const [name, rows] of Object.entries(seed)) {
    store[name] = rows.map((row) => new FakeRecord(name, row))
  }
  const byField = (rows, field, expected) =>
    rows.filter((r) => String(r.get(field) || '') === String(expected))
  return {
    store,
    findRecordById(name, id) {
      const row = (store[name] || []).find((r) => r.get('id') === id)
      if (!row) throw new Error(`not found: ${name}/${id}`)
      return row
    },
    findRecordsByFilter(name, filter, _sort, _limit, _offset, params = {}) {
      const rows = store[name] || []
      if (name === 'participants') {
        if (filter === 'group = {:grp} && status != "cancelled" && user != ""') {
          return byField(rows, 'group', params.grp).filter(
            (r) => r.get('status') !== 'cancelled' && String(r.get('user') || '') !== '',
          )
        }
        if (filter === 'user = {:user} && group = {:grp} && status != "cancelled"') {
          return byField(byField(rows, 'user', params.user), 'group', params.grp).filter(
            (r) => r.get('status') !== 'cancelled',
          )
        }
        if (filter === 'pilgrimage = {:pg} && status != "cancelled" && user != ""') {
          return byField(rows, 'pilgrimage', params.pg).filter(
            (r) => r.get('status') !== 'cancelled' && String(r.get('user') || '') !== '',
          )
        }
        if (filter === 'user = {:user} && pilgrimage = {:pg} && status != "cancelled"') {
          return byField(byField(rows, 'user', params.user), 'pilgrimage', params.pg).filter(
            (r) => r.get('status') !== 'cancelled',
          )
        }
      }
      if (name === 'users') {
        if (filter === 'role = "admin" && assigned_pilgrimage = {:pg}') {
          return byField(byField(rows, 'role', 'admin'), 'assigned_pilgrimage', params.pg)
        }
        if (filter === 'role = "opiekun" && assigned_pilgrimage = {:pg}') {
          return byField(byField(rows, 'role', 'opiekun'), 'assigned_pilgrimage', params.pg)
        }
      }
      throw new Error(`nieoczekiwany filtr: ${name}: ${filter}`)
    },
    save(record) {
      store[record.collection] = store[record.collection] || []
      if (!store[record.collection].includes(record)) store[record.collection].push(record)
    },
  }
}

const room = (data) =>
  new FakeRecord('chat_rooms', {
    pilgrimage: 'pg1',
    room_type: 'group',
    group: '',
    ...data,
  })

function seedApp() {
  return fakeApp({
    groups: [
      { id: 'gA', pilgrimage: 'pg1', created_by: '' },
      { id: 'gB', pilgrimage: 'pg1', created_by: 'creatorB' },
      { id: 'gC', pilgrimage: 'pg1', created_by: '' },
    ],
    users: [
      { id: 'admin1', role: 'admin', assigned_pilgrimage: 'pg1', is_superadmin: false },
      { id: 'guardA', role: 'opiekun', assigned_pilgrimage: 'pg1', guardian_group: 'gA' },
      { id: 'guardB', role: 'opiekun', assigned_pilgrimage: 'pg1', guardian_group: 'gB' },
      { id: 'guardC', role: 'opiekun', assigned_pilgrimage: 'pg1', guardian_group: 'gC' },
      { id: 'creatorB', role: 'opiekun', assigned_pilgrimage: 'pg1', guardian_group: '' },
      { id: 'memberA', role: 'user' },
      { id: 'memberB', role: 'user' },
      { id: 'memberC', role: 'user' },
      { id: 'cancelledC', role: 'user' },
    ],
    participants: [
      { id: 'pA', user: 'memberA', pilgrimage: 'pg1', group: 'gA', status: 'confirmed' },
      { id: 'pB', user: 'memberB', pilgrimage: 'pg1', group: 'gB', status: 'confirmed' },
      { id: 'pC', user: 'memberC', pilgrimage: 'pg1', group: 'gC', status: 'waitlist' },
      { id: 'pCX', user: 'cancelledC', pilgrimage: 'pg1', group: 'gC', status: 'cancelled' },
    ],
  })
}

test('roomGroupIds: groups multi, fallback do group, puste', () => {
  assert.deepEqual(helpers.roomGroupIds(room({ groups: ['gB', 'gC'] })), ['gB', 'gC'])
  assert.deepEqual(helpers.roomGroupIds(room({ groups: [], group: 'gA' })), ['gA'])
  assert.deepEqual(helpers.roomGroupIds(room({ groups: [], group: '' })), [])
  assert.deepEqual(helpers.roomGroupIds(null), [])
})

test('listRoomMemberIds dla pokoju [B, C] to unia członków B i C, bez grupy A i anulowanych', () => {
  const app = seedApp()
  const ids = e2ee.listRoomMemberIds(app, room({ groups: ['gB', 'gC'] }), helpers)
  for (const expected of ['memberB', 'memberC', 'admin1', 'guardB', 'guardC', 'creatorB']) {
    assert.ok(ids.includes(expected), `brak ${expected} w ${ids.join(',')}`)
  }
  for (const excluded of ['memberA', 'guardA', 'cancelledC']) {
    assert.ok(!ids.includes(excluded), `${excluded} nie powinien być członkiem`)
  }
  assert.equal(new Set(ids).size, ids.length, 'duplikaty w liście członków')
})

test('listRoomMemberIds pokoju bez grup to cała pielgrzymka', () => {
  const app = seedApp()
  const ids = e2ee.listRoomMemberIds(app, room({ groups: [], group: '' }), helpers)
  assert.ok(ids.includes('memberA'))
  assert.ok(ids.includes('memberB'))
  assert.ok(!ids.includes('cancelledC'))
})

test('rotationNeeded po usunięciu grupy C z pokoju [B, C], gdy klucz ma tylko członek C', () => {
  const app = seedApp()
  const idsBefore = e2ee.listRoomMemberIds(app, room({ groups: ['gB', 'gC'] }), helpers)
  const rows = [{ user: 'memberC', version: 3 }]
  assert.equal(e2ee.rotationNeeded(rows, idsBefore, 3), false)
  const idsAfter = e2ee.listRoomMemberIds(app, room({ groups: ['gB'] }), helpers)
  assert.ok(idsAfter.includes('memberB'))
  assert.ok(!idsAfter.includes('memberC'))
  assert.equal(e2ee.rotationNeeded(rows, idsAfter, 3), true)
})

test('canModerateRoom i isRoomMember: opiekun grupy B w pokoju [B, C] tak, opiekun A nie', () => {
  const app = seedApp()
  const multi = room({ groups: ['gB', 'gC'] })
  const guardA = app.findRecordById('users', 'guardA')
  const guardB = app.findRecordById('users', 'guardB')
  assert.equal(helpers.canModerateRoom(app, multi, guardB), true)
  assert.equal(helpers.canModerateRoom(app, multi, guardA), false)
  assert.equal(helpers.isRoomMember(app, multi, 'guardB'), true)
  assert.equal(helpers.isRoomMember(app, multi, 'guardA'), false)
  assert.equal(helpers.isRoomMember(app, multi, 'memberB'), true)
  assert.equal(helpers.isRoomMember(app, multi, 'memberA'), false)
})
