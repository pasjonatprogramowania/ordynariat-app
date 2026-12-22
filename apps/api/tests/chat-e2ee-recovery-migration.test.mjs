// #720: migracja odzyskiwania wielowarstwowego klucza E2E (JSVM PocketBase
// odwzorowany w `node:vm`) oraz czystka retencji parowań urządzeń.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const MIGRATION = readFileSync(
  new URL('../migrations/1751010800_chat_e2ee_recovery.js', import.meta.url),
  'utf8',
)
const SCHEMA = JSON.parse(
  readFileSync(new URL('../migrations/expected-schema.json', import.meta.url), 'utf8'),
)
const RETENTION = readFileSync(new URL('../hooks/lib/retention.js', import.meta.url), 'utf8')

const AUTH = '@request.auth.id != ""'
const OWN = `${AUTH} && user = @request.auth.id`
const ADDED = [
  'auto_blob',
  'passkey_blob',
  'passkey_credential_id',
  'auto_recovery_enabled',
  'kek_version',
  'failed_unseal_attempts',
  'unseal_locked_until',
]
const SERVER_BLOCKED = ['auto_blob', 'kek_version', 'failed_unseal_attempts', 'unseal_locked_until']
const PAIRING_INDEXES = [
  'CREATE INDEX `idx_chat_device_pairings_expires` ON `chat_device_pairings` (`expires_at`)',
  'CREATE INDEX `idx_chat_device_pairings_user` ON `chat_device_pairings` (`user`)',
]

class Fields {
  constructor() {
    this.list = []
  }
  add(...fields) {
    this.list.push(...fields)
  }
  removeByName(name) {
    this.list = this.list.filter((field) => field.name !== name)
  }
  getByName(name) {
    return this.list.find((field) => field.name === name) || null
  }
}

class Collection {
  constructor(props) {
    Object.assign(
      this,
      {
        type: 'base',
        listRule: null,
        viewRule: null,
        createRule: null,
        updateRule: null,
        deleteRule: null,
        indexes: [],
      },
      props,
    )
    this.fields = new Fields()
  }
}

class Field {
  constructor(props) {
    Object.assign(this, props)
  }
}

function fakeApp() {
  const collections = new Map()
  collections.set('users', new Collection({ id: 'users_collection_id', name: 'users', type: 'auth' }))
  const backups = new Collection({
    id: 'backups_collection_id',
    name: 'chat_key_backups',
    listRule: OWN,
    viewRule: OWN,
    createRule: `${AUTH} && @request.body.user = @request.auth.id`,
    updateRule: `${OWN} && @request.body.user:isset = false`,
    deleteRule: OWN,
    indexes: ['CREATE UNIQUE INDEX `idx_chat_key_backups_user` ON `chat_key_backups` (`user`)'],
  })
  for (const name of ['user', 'blob', 'created', 'updated']) backups.fields.add(new Field({ name }))
  collections.set('chat_key_backups', backups)
  return {
    collections,
    findCollectionByNameOrId(name) {
      const collection = collections.get(name)
      if (!collection) throw new Error(`missing collection ${name}`)
      return collection
    },
    save(collection) {
      collections.set(collection.name, collection)
    },
    delete(collection) {
      collections.delete(collection.name)
    },
  }
}

function loadMigration() {
  let up
  let down
  vm.runInNewContext(MIGRATION, {
    migrate: (u, d) => {
      up = u
      down = d
    },
    Collection,
    RelationField: Field,
    TextField: Field,
    BoolField: Field,
    NumberField: Field,
    DateField: Field,
    SelectField: Field,
    AutodateField: Field,
  })
  return { up, down }
}

function loadRetention($app) {
  const context = { $app, $os: { getenv: () => '' }, module: { exports: {} } }
  vm.runInNewContext(RETENTION, context)
  return context.module.exports
}

test('up: rozszerza chat_key_backups i tworzy chat_device_pairings', () => {
  const { up } = loadMigration()
  const app = fakeApp()
  up(app)

  const backups = app.findCollectionByNameOrId('chat_key_backups')
  const expected = {
    auto_blob: { max: 8000 },
    passkey_blob: { max: 8000 },
    passkey_credential_id: { max: 512 },
    auto_recovery_enabled: {},
    kek_version: { min: 0, onlyInt: true },
    failed_unseal_attempts: { min: 0, onlyInt: true },
    unseal_locked_until: {},
  }
  for (const [name, props] of Object.entries(expected)) {
    const field = backups.fields.getByName(name)
    assert.ok(field, name)
    for (const [key, value] of Object.entries(props)) assert.equal(field[key], value, `${name}.${key}`)
  }
  assert.ok(backups.fields.getByName('blob'), 'istniejące pole zostaje')

  for (const rule of [backups.createRule, backups.updateRule]) {
    assert.ok(rule.startsWith(AUTH))
    for (const name of SERVER_BLOCKED) {
      assert.ok(rule.includes(`@request.body.${name}:isset = false`), name)
    }
    // Pola, którymi właściciel nadal zarządza, nie są blokowane.
    for (const name of ['blob', 'passkey_blob', 'passkey_credential_id', 'auto_recovery_enabled']) {
      assert.ok(!rule.includes(`@request.body.${name}:isset`), name)
    }
  }
  assert.ok(backups.createRule.includes('@request.body.user = @request.auth.id'))
  assert.ok(backups.updateRule.includes('user = @request.auth.id'))
  assert.ok(backups.updateRule.includes('@request.body.user:isset = false'))
  assert.equal(backups.listRule, OWN)
  assert.equal(backups.viewRule, OWN)
  assert.equal(backups.deleteRule, OWN)

  const pairings = app.findCollectionByNameOrId('chat_device_pairings')
  assert.equal(pairings.type, 'base')
  assert.equal(pairings.listRule, OWN)
  assert.equal(pairings.viewRule, OWN)
  assert.equal(pairings.createRule, null)
  assert.equal(pairings.updateRule, null)
  assert.equal(pairings.deleteRule, OWN)
  for (const name of [
    'user',
    'ephemeral_pub',
    'verify_code',
    'wrapped_payload',
    'status',
    'expires_at',
    'created',
    'updated',
  ]) {
    assert.ok(pairings.fields.getByName(name), name)
  }
  const user = pairings.fields.getByName('user')
  assert.equal(user.required, true)
  assert.equal(user.minSelect, 1)
  assert.equal(user.maxSelect, 1)
  assert.equal(user.cascadeDelete, true)
  assert.equal(user.collectionId, 'users_collection_id')
  assert.deepEqual(
    [...pairings.fields.getByName('status').values],
    ['pending', 'completed', 'consumed', 'expired'],
  )
  // Tablica pochodzi z innego realm-u vm, więc porównujemy kopię.
  assert.deepEqual([...pairings.indexes], PAIRING_INDEXES)
})

test('down: usuwa kolekcję i 7 pól, przywraca reguły chat_key_backups', () => {
  const { up, down } = loadMigration()
  const app = fakeApp()
  up(app)
  down(app)

  const backups = app.findCollectionByNameOrId('chat_key_backups')
  for (const name of ADDED) assert.equal(backups.fields.getByName(name), null, name)
  assert.ok(backups.fields.getByName('blob'))
  assert.equal(backups.listRule, OWN)
  assert.equal(backups.viewRule, OWN)
  assert.equal(backups.createRule, `${AUTH} && @request.body.user = @request.auth.id`)
  assert.equal(backups.updateRule, `${OWN} && @request.body.user:isset = false`)
  assert.equal(backups.deleteRule, OWN)
  assert.throws(() => app.findCollectionByNameOrId('chat_device_pairings'))
})

test('expected-schema.json: zgodny z migracją i posortowany', () => {
  const { up } = loadMigration()
  const app = fakeApp()
  up(app)

  const names = Object.keys(SCHEMA.collections)
  assert.deepEqual(names, [...names].sort(), 'kolekcje posortowane')

  const backups = SCHEMA.collections.chat_key_backups
  const types = {
    auto_blob: 'text',
    auto_recovery_enabled: 'bool',
    blob: 'text',
    created: 'autodate',
    failed_unseal_attempts: 'number',
    kek_version: 'number',
    passkey_blob: 'text',
    passkey_credential_id: 'text',
    unseal_locked_until: 'date',
    updated: 'autodate',
    user: 'relation',
  }
  assert.deepEqual(backups.fields, types)
  assert.deepEqual(Object.keys(backups.fields), [...Object.keys(backups.fields)].sort())
  const liveBackups = app.findCollectionByNameOrId('chat_key_backups')
  assert.equal(backups.createRule, liveBackups.createRule)
  assert.equal(backups.updateRule, liveBackups.updateRule)

  const pairings = SCHEMA.collections.chat_device_pairings
  assert.equal(pairings.type, 'base')
  assert.deepEqual(pairings.fields, {
    created: 'autodate',
    ephemeral_pub: 'text',
    expires_at: 'date',
    status: 'select',
    updated: 'autodate',
    user: 'relation',
    verify_code: 'text',
    wrapped_payload: 'text',
  })
  assert.deepEqual(pairings.indexes, PAIRING_INDEXES)
  assert.equal(pairings.listRule, OWN)
  assert.equal(pairings.viewRule, OWN)
  assert.equal(pairings.createRule, null)
  assert.equal(pairings.updateRule, null)
  assert.equal(pairings.deleteRule, OWN)
})

test('cleanupExpiredChatDevicePairings: usuwa wygasłe/zużyte, brak kolekcji = 0', () => {
  const deleted = []
  const calls = []
  let first = true
  const rows = [{ id: 'p1' }, { id: 'p2' }]
  const retention = loadRetention({
    findRecordsByFilter(collection, filter, sort, limit, offset, params) {
      calls.push({ collection, filter, sort, limit, offset, params })
      if (first) {
        first = false
        return rows
      }
      return []
    },
    delete(record) {
      deleted.push(record.id)
    },
  })
  assert.equal(typeof retention.cleanupExpiredChatDevicePairings, 'function')
  assert.equal(retention.cleanupExpiredChatDevicePairings(Date.UTC(2026, 0, 2, 3, 4, 5)), 2)
  assert.deepEqual(deleted, ['p1', 'p2'])
  assert.equal(calls[0].collection, 'chat_device_pairings')
  assert.ok(calls[0].filter.includes('expires_at < {:now}'))
  assert.ok(calls[0].filter.includes('status = "consumed"'))
  assert.ok(calls[0].filter.includes('status = "expired"'))
  assert.equal(calls[0].params.now, '2026-01-02 03:04:05.000Z')

  // Starsze bazy bez kolekcji: wyjątek połknięty, zero usunięć.
  const missing = loadRetention({
    findRecordsByFilter() {
      throw new Error('missing collection')
    },
    delete() {
      throw new Error('nie powinno się wykonać')
    },
  })
  assert.equal(missing.cleanupExpiredChatDevicePairings(Date.now()), 0)

  // Bez argumentu działa na bieżącym zegarze.
  const silent = loadRetention({ findRecordsByFilter: () => [], delete() {} })
  assert.equal(silent.cleanupExpiredChatDevicePairings(), 0)
})
