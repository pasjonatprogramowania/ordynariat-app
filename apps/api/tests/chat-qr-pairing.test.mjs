// Issue #723: parowanie QR urządzeń czatu E2E - pełny cykl życia rekordu parowania.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

// JSVM PocketBase ma globalny konstruktor Record; w Node podmieniamy go na atrapę.
let seq = 0
class FakeRecord {
  constructor(collection) {
    this.collection = collection
    this.id = `pairing-${++seq}`
    this.data = {}
  }
  get(name) {
    return this.data[name]
  }
  set(name, value) {
    this.data[name] = value
  }
}
globalThis.Record = FakeRecord

const lib = require('../hooks/lib/chatQrPairing.js')

const PUB = 'A'.repeat(43) + '='
const T0 = Date.parse('2026-12-22T10:00:00.000Z')

function fakeApp() {
  const store = new Map()
  return {
    store,
    findCollectionByNameOrId(name) {
      return { name }
    },
    findRecordById(name, id) {
      const record = store.get(id)
      if (!record) throw new Error(`not found: ${name}/${id}`)
      return record
    },
    save(record) {
      store.set(record.id, record)
    },
  }
}

function createPairing(app, overrides = {}) {
  return lib.handleCreatePairing({
    authId: 'user-a',
    ephemeralPub: PUB,
    app,
    nowMs: T0,
    generateCode: () => 42,
    ...overrides,
  })
}

test('generateVerifyCode zawsze zwraca 4 cyfry', () => {
  assert.equal(
    lib.generateVerifyCode(() => '0042'),
    '0042',
  )
  assert.equal(
    lib.generateVerifyCode(() => 7),
    '0007',
  )
  assert.equal(
    lib.generateVerifyCode(() => 9999),
    '9999',
  )
  assert.equal(
    lib.generateVerifyCode(() => 12345),
    '2345',
  )
  assert.equal(
    lib.generateVerifyCode(() => Number.NaN),
    '0000',
  )
})

test('pełny cykl: create -> pending 202 -> approve 200 -> consume 200 (czyści ładunek) -> 410', () => {
  const app = fakeApp()
  const created = createPairing(app)
  assert.equal(created.status, 201)
  assert.equal(created.body.verifyCode, '0042')
  assert.equal(created.body.expiresAt, '2026-12-22 10:03:00.000Z')
  const id = created.body.id

  const pending = lib.handleConsumePairing({ authId: 'user-a', pairingId: id, app, nowMs: T0 + 1000 })
  assert.equal(pending.status, 202)
  assert.deepEqual(pending.body, { status: 'pending' })

  const events = []
  const approved = lib.handleApprovePairing({
    authId: 'user-a',
    pairingId: id,
    verifyCode: '0042',
    wrappedPayload: 'wrapped-secret',
    app,
    nowMs: T0 + 2000,
    writeSecurityEvent: (details) => events.push(details),
  })
  assert.equal(approved.status, 200)
  assert.deepEqual(approved.body, { ok: true })
  assert.deepEqual(events, ['e2ee_qr_pairing_approved'])

  const consumed = lib.handleConsumePairing({ authId: 'user-a', pairingId: id, app, nowMs: T0 + 3000 })
  assert.equal(consumed.status, 200)
  assert.deepEqual(consumed.body, { status: 'completed', wrappedPayload: 'wrapped-secret' })
  assert.equal(app.store.get(id).get('wrapped_payload'), '')
  assert.equal(app.store.get(id).get('status'), 'consumed')

  const again = lib.handleConsumePairing({ authId: 'user-a', pairingId: id, app, nowMs: T0 + 4000 })
  assert.equal(again.status, 410)
  assert.equal(again.body.code, 'pairing_already_consumed')
})

test('wygasły QR: consume i approve zwracają 410 i oznaczają rekord jako expired', () => {
  const app = fakeApp()
  const id = createPairing(app).body.id
  const afterTtl = T0 + lib.PAIRING_TTL_MS + 1

  const consumed = lib.handleConsumePairing({ authId: 'user-a', pairingId: id, app, nowMs: afterTtl })
  assert.equal(consumed.status, 410)
  assert.equal(consumed.body.code, 'pairing_expired')
  assert.equal(app.store.get(id).get('status'), 'expired')

  const app2 = fakeApp()
  const id2 = createPairing(app2).body.id
  const approved = lib.handleApprovePairing({
    authId: 'user-a',
    pairingId: id2,
    verifyCode: '0042',
    wrappedPayload: 'wrapped-secret',
    app: app2,
    nowMs: afterTtl,
  })
  assert.equal(approved.status, 410)
  assert.equal(approved.body.code, 'pairing_expired')
  assert.equal(app2.store.get(id2).get('status'), 'expired')
})

test('inny użytkownik nie może zatwierdzić ani odebrać parowania (403)', () => {
  const app = fakeApp()
  const id = createPairing(app).body.id

  const approved = lib.handleApprovePairing({
    authId: 'user-b',
    pairingId: id,
    verifyCode: '0042',
    wrappedPayload: 'wrapped-secret',
    app,
    nowMs: T0 + 1000,
  })
  assert.equal(approved.status, 403)

  const consumed = lib.handleConsumePairing({ authId: 'user-b', pairingId: id, app, nowMs: T0 + 1000 })
  assert.equal(consumed.status, 403)
})

test('błędny kod weryfikacyjny to 400 bez zatwierdzenia', () => {
  const app = fakeApp()
  const id = createPairing(app).body.id
  const approved = lib.handleApprovePairing({
    authId: 'user-a',
    pairingId: id,
    verifyCode: '0043',
    wrappedPayload: 'wrapped-secret',
    app,
    nowMs: T0 + 1000,
  })
  assert.equal(approved.status, 400)
  assert.equal(approved.body.code, 'verify_code_mismatch')
  assert.equal(app.store.get(id).get('status'), 'pending')
})

test('ponowne zatwierdzenie zakończonego parowania to 409', () => {
  const app = fakeApp()
  const id = createPairing(app).body.id
  const input = {
    authId: 'user-a',
    pairingId: id,
    verifyCode: '0042',
    wrappedPayload: 'wrapped-secret',
    app,
    nowMs: T0 + 1000,
  }
  assert.equal(lib.handleApprovePairing(input).status, 200)
  assert.equal(lib.handleApprovePairing({ ...input, nowMs: T0 + 2000 }).status, 409)
})

test('walidacja wejścia: 401 bez logowania, 400 dla złego klucza i ładunku, 404 dla obcego id', () => {
  const app = fakeApp()
  assert.equal(lib.handleCreatePairing({ ephemeralPub: PUB, app, nowMs: T0 }).status, 401)
  assert.equal(createPairing(app, { ephemeralPub: 'short' }).status, 400)
  assert.equal(createPairing(app, { ephemeralPub: 'A'.repeat(201) }).status, 400)
  assert.equal(createPairing(app, { ephemeralPub: '' }).status, 400)

  const id = createPairing(app).body.id
  assert.equal(
    lib.handleApprovePairing({
      authId: 'user-a',
      pairingId: id,
      verifyCode: '0042',
      wrappedPayload: '',
      app,
      nowMs: T0,
    }).status,
    400,
  )
  assert.equal(
    lib.handleApprovePairing({
      authId: 'user-a',
      pairingId: id,
      verifyCode: '0042',
      wrappedPayload: 'x'.repeat(lib.MAX_WRAPPED_PAYLOAD + 1),
      app,
      nowMs: T0,
    }).status,
    400,
  )
  assert.equal(
    lib.handleApprovePairing({
      authId: 'user-a',
      pairingId: 'missing',
      verifyCode: '0042',
      wrappedPayload: 'wrapped-secret',
      app,
      nowMs: T0,
    }).status,
    404,
  )
  assert.equal(
    lib.handleConsumePairing({ authId: 'user-a', pairingId: 'missing', app, nowMs: T0 }).status,
    404,
  )
})
