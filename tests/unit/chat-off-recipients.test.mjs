// ADR-0117: chatOffRecipientIds pyta tylko o kandydatów na odbiorców, partiami po 50 id.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import lib from '../../apps/api/hooks/lib/groupFeatures.js'

const rec = (collection, fields = {}) => ({
  id: fields.id || `${collection}-x`,
  getString: (key) => (fields[key] === undefined ? '' : String(fields[key])),
})

const makeApp = (seed = {}, options = {}) => {
  const calls = []
  return {
    calls,
    findRecordsByFilter(collection, filter, _sort, _limit, _offset, params = {}) {
      calls.push({ collection, filter, params })
      if (options.fail) throw new Error('db error')
      const bound = Object.values(params).map(String)
      return (seed[collection] || [])
        .filter((row) =>
          bound.length ? bound.includes(String(row.id)) || bound.includes(String(row.user)) : true,
        )
        .map((row) => rec(collection, row))
    },
  }
}

test('pyta tylko o kandydatów i zwraca wyłącznie ich', () => {
  const app = makeApp({
    users: [
      { id: 'u1', role: 'user' },
      { id: 'u2', role: 'user' },
      { id: 'u3', role: 'user' },
    ],
    participants: [{ id: 'part1', user: 'u2' }],
  })

  const off = lib.chatOffRecipientIds(app, 'pOn', ['u1', 'u2', 'u9'])

  assert.deepEqual(Object.keys(off).sort(), ['u1', 'u2'])
  assert.equal(off.u3, undefined, 'osoba spoza kandydatów nie trafia do wyniku')
  assert.equal(app.calls.length, 2, 'jedna partia = dwa zapytania')
  assert.equal(app.calls[0].params.cu0, 'u1', 'id jest wiązane parametrem, nie wklejane')
  assert.ok(app.calls[0].filter.includes('id = {:cu0}'))
  assert.equal(app.calls[1].params.cp1, 'u2')
  assert.ok(app.calls[1].filter.includes('user = {:cp1}'))
})

test('ponad 50 kandydatów to partie po 50 id', () => {
  const ids = Array.from({ length: 120 }, (_value, index) => `u${index}`)
  const app = makeApp({ users: ids.map((id) => ({ id, role: 'user' })) })

  lib.chatOffRecipientIds(app, 'pOn', ids)

  assert.equal(app.calls.length, 6, '3 partie × 2 kolekcje')
  for (const call of app.calls) {
    assert.ok(Object.keys(call.params).length <= 50, 'partia ma najwyżej 50 id')
  }
})

test('pusta lista kandydatów nie pyta bazy', () => {
  const app = makeApp({})

  assert.deepEqual(lib.chatOffRecipientIds(app, 'pOn', []), {})
  assert.deepEqual(lib.chatOffRecipientIds(app, '', ['u1']), {})
  assert.equal(app.calls.length, 0)
})

test('błąd odczytu nadal oznacza brak wykluczeń', () => {
  const app = makeApp({}, { fail: true })

  assert.deepEqual(lib.chatOffRecipientIds(app, 'pOn', ['u1', 'u2']), {})
})

test('bez listy kandydatów zachowanie sprzed optymalizacji: dwa zapytania', () => {
  const app = makeApp({ users: [{ id: 'u1', role: 'user' }] })

  const off = lib.chatOffRecipientIds(app, 'pOn')

  assert.equal(off.u1, true)
  assert.equal(app.calls.length, 2)
  assert.deepEqual(app.calls[0].params, {})
})
