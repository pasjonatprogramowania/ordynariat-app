// Issue #718: testy jednostkowe logiki auto-recovery czatu E2E.
// Prawdziwe AES-256-GCM z node:crypto udaje adapter $security.encrypt/decrypt z JSVM.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import lib from '../hooks/lib/chatAutoRecovery.js'

const NOW = Date.parse('2026-12-22T10:00:00.000Z')
const RECOVERY_KEY = 'k'.repeat(32)
// To samo co $security.hs256 w JSVM: HMAC-SHA256 jako hex.
const hmac = (text, key) => crypto.createHmac('sha256', key).update(text).digest('hex')

// --- adapter kryptograficzny (AES-256-GCM, format: iv|tag|ciphertext, base64) ---

function keyBytes(key) {
  return Buffer.from(String(key).slice(0, 32), 'utf8')
}

const cryptoAdapter = {
  hmac,
  encrypt(plain, key) {
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', keyBytes(key), iv)
    const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
  },
  decrypt(blob, key) {
    const raw = Buffer.from(String(blob), 'base64')
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBytes(key), raw.subarray(0, 12))
    decipher.setAuthTag(raw.subarray(12, 28))
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')
  },
}

// --- atrapy PocketBase -------------------------------------------------------

function createRecord(data = {}) {
  const fields = { ...data }
  return {
    fields,
    get(name) {
      return fields[name]
    },
    set(name, value) {
      fields[name] = value
    },
  }
}

function createApp(records = []) {
  const saved = []
  return {
    records,
    saved,
    findFirstRecordByFilter(collection, _filter, params) {
      assert.equal(collection, 'chat_key_backups')
      const hit = records.find((record) => record.get('user') === params.u)
      if (!hit) throw new Error('not found')
      return hit
    },
    save(record) {
      saved.push(record)
    },
  }
}

function backup(user, overrides = {}) {
  return createRecord({
    user,
    blob: 'legacy-blob',
    auto_blob: '',
    kek_version: 1,
    auto_recovery_enabled: false,
    failed_unseal_attempts: 0,
    unseal_locked_until: '',
    ...overrides,
  })
}

function makeDeps(records = [], overrides = {}) {
  const logs = []
  const alerts = []
  const store = new Map()
  return Object.assign(
    {
      app: createApp(records),
      crypto: cryptoAdapter,
      freshOtpStore: store,
      recoveryKey: RECOVERY_KEY,
      nowMs: NOW,
      sendAlertEmail: (email) => alerts.push(email),
      writeAccessLog: (userId, action) => logs.push([userId, action]),
      store,
      logs,
      alerts,
    },
    overrides,
  )
}

// --- pełny cykl seal -> unseal ------------------------------------------------

test('seal -> unseal zwraca payload, zeruje liczniki, loguje i wysyła alert, OTP jest jednorazowe', () => {
  const record = backup('user-a')
  const deps = makeDeps([record])
  const payload = 'opakowany-klucz-pokoju-A'

  lib.recordFreshOtpAuth(deps.store, 'user-a', NOW)

  const sealed = lib.handleSeal({ ...deps, authId: 'user-a', payload })
  assert.equal(sealed.status, 200)
  assert.deepEqual(sealed.body, { ok: true, kekVersion: lib.CURRENT_KEK_VERSION })
  assert.notEqual(record.get('auto_blob'), '')
  assert.equal(record.get('auto_recovery_enabled'), true)
  assert.equal(record.get('kek_version'), lib.CURRENT_KEK_VERSION)
  assert.equal(record.get('failed_unseal_attempts'), 0)
  assert.equal(record.get('unseal_locked_until'), '')

  const unsealed = lib.handleUnseal({ ...deps, authId: 'user-a', userEmail: 'a@example.com' })
  assert.equal(unsealed.status, 200)
  assert.deepEqual(unsealed.body, { payload, kekVersion: lib.CURRENT_KEK_VERSION })
  assert.equal(record.get('failed_unseal_attempts'), 0)
  assert.equal(record.get('unseal_locked_until'), '')
  assert.deepEqual(deps.logs, [['user-a', 'e2ee_auto_recovery_unseal']])
  assert.deepEqual(deps.alerts, ['a@example.com'])

  // Grant zużyty: drugi unseal bez nowego OTP jest odrzucony i logowany jako denied.
  const second = lib.handleUnseal({ ...deps, authId: 'user-a', userEmail: 'a@example.com' })
  assert.equal(second.status, 403)
  assert.deepEqual(second.body, { code: 'fresh_otp_required' })
  assert.deepEqual(deps.logs, [
    ['user-a', 'e2ee_auto_recovery_unseal'],
    ['user-a', 'e2ee_auto_recovery_unseal_denied'],
  ])
  assert.deepEqual(deps.alerts, ['a@example.com'])
})

// --- okno świeżego OTP --------------------------------------------------------

test('OTP starsze niż 5 minut daje 403 fresh_otp_required i wpis denied', () => {
  const record = backup('user-a', {
    auto_blob: cryptoAdapter.encrypt('x', lib.userRecoveryKey(hmac, RECOVERY_KEY, 'user-a')),
    auto_recovery_enabled: true,
  })
  const deps = makeDeps([record])

  // Granica okna: dokładnie 5 min jeszcze przechodzi, 5 min + 1 ms już nie.
  lib.recordFreshOtpAuth(deps.store, 'user-a', NOW - lib.OTP_RECOVERY_WINDOW_MS)
  assert.equal(lib.hasFreshOtpAuth(deps.store, 'user-a', NOW), true)
  lib.recordFreshOtpAuth(deps.store, 'user-a', NOW - lib.OTP_RECOVERY_WINDOW_MS - 1)
  assert.equal(lib.hasFreshOtpAuth(deps.store, 'user-a', NOW), false)

  const res = lib.handleUnseal({ ...deps, authId: 'user-a' })
  assert.equal(res.status, 403)
  assert.deepEqual(res.body, { code: 'fresh_otp_required' })
  assert.deepEqual(deps.logs, [['user-a', 'e2ee_auto_recovery_unseal_denied']])
})

// --- brak uwierzytelnienia ----------------------------------------------------

test('brak authId daje 401 we wszystkich handlerach', () => {
  const deps = makeDeps([backup('user-a')])
  for (const authId of ['', undefined, null]) {
    assert.equal(lib.handleSeal({ ...deps, authId, payload: 'x' }).status, 401)
    assert.equal(lib.handleUnseal({ ...deps, authId }).status, 401)
    assert.equal(lib.handleDisable({ ...deps, authId }).status, 401)
  }
})

// --- izolacja użytkowników ----------------------------------------------------

test('użytkownik A nie czyta ani nie czyści kopii użytkownika B', () => {
  const recordB = backup('user-b', { auto_blob: 'blob-B', auto_recovery_enabled: true })
  const onlyB = makeDeps([recordB])
  lib.recordFreshOtpAuth(onlyB.store, 'user-a', NOW)

  assert.equal(lib.handleUnseal({ ...onlyB, authId: 'user-a' }).status, 404)
  assert.equal(lib.handleDisable({ ...onlyB, authId: 'user-a' }).status, 404)
  assert.equal(recordB.get('auto_blob'), 'blob-B')
  assert.equal(recordB.get('auto_recovery_enabled'), true)

  const recordA = backup('user-a', { auto_blob: 'blob-A', auto_recovery_enabled: true })
  const both = makeDeps([recordA, recordB])
  lib.recordFreshOtpAuth(both.store, 'user-a', NOW)
  assert.equal(lib.handleDisable({ ...both, authId: 'user-a' }).status, 200)
  assert.equal(recordA.get('auto_blob'), '')
  assert.equal(recordB.get('auto_blob'), 'blob-B')
})

// --- limit prób i blokada -----------------------------------------------------

test('5 nieudanych prób odszyfrowania blokuje unseal na 15 minut (429 unseal_locked)', () => {
  const record = backup('user-a')
  const deps = makeDeps([record])
  lib.recordFreshOtpAuth(deps.store, 'user-a', NOW)
  assert.equal(lib.handleSeal({ ...deps, authId: 'user-a', payload: 'sekret' }).status, 200)

  const wrongKey = 'w'.repeat(32)
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = lib.handleUnseal({ ...deps, authId: 'user-a', recoveryKey: wrongKey })
    assert.equal(res.status, 500)
    assert.deepEqual(res.body, { code: 'unseal_failed' })
    assert.equal(record.get('failed_unseal_attempts'), attempt)
  }

  const fifth = lib.handleUnseal({ ...deps, authId: 'user-a', recoveryKey: wrongKey })
  assert.equal(fifth.status, 429)
  assert.equal(fifth.body.code, 'unseal_locked')
  assert.ok(fifth.body.retryAfterSec > 0)
  assert.ok(Date.parse(record.get('unseal_locked_until')) > NOW)

  // Blokada obowiązuje nawet przy poprawnym kluczu i nowym OTP.
  const lockedAt = NOW + 1000
  lib.recordFreshOtpAuth(deps.store, 'user-a', lockedAt)
  const stillLocked = lib.handleUnseal({ ...deps, authId: 'user-a', nowMs: lockedAt })
  assert.equal(stillLocked.status, 429)
  assert.equal(stillLocked.body.code, 'unseal_locked')
  // Każda próba i blokada zostawia ślad w dzienniku (ADR-0120, warstwa 3 pkt 4).
  assert.deepEqual(
    deps.logs.map(([, action]) => action),
    [
      ...Array(4).fill('e2ee_auto_recovery_unseal_failed'),
      ...Array(2).fill('e2ee_auto_recovery_unseal_locked'),
    ],
  )

  // Po wygaśnięciu blokady poprawny klucz znów działa.
  const afterLock = NOW + lib.UNSEAL_LOCKOUT_MS + 1000
  lib.recordFreshOtpAuth(deps.store, 'user-a', afterLock)
  const recovered = lib.handleUnseal({ ...deps, authId: 'user-a', nowMs: afterLock })
  assert.equal(recovered.status, 200)
  assert.equal(recovered.body.payload, 'sekret')
  assert.equal(record.get('failed_unseal_attempts'), 0)
  assert.equal(record.get('unseal_locked_until'), '')
})

test('po wygaśnięciu blokady licznik prób zaczyna się od zera (#830)', () => {
  const record = backup('user-a')
  const deps = makeDeps([record])
  lib.recordFreshOtpAuth(deps.store, 'user-a', NOW)
  assert.equal(lib.handleSeal({ ...deps, authId: 'user-a', payload: 'sekret' }).status, 200)

  const wrongKey = 'w'.repeat(32)
  for (let attempt = 1; attempt <= lib.MAX_UNSEAL_ATTEMPTS; attempt++) {
    lib.handleUnseal({ ...deps, authId: 'user-a', recoveryKey: wrongKey })
  }
  assert.equal(record.get('failed_unseal_attempts'), lib.MAX_UNSEAL_ATTEMPTS)
  assert.notEqual(record.get('unseal_locked_until'), '')

  // Blokada wygasła, ale licznik wciąż ma 5 - bez resetu pierwsza porażka
  // natychmiast blokowałaby ponownie na 15 minut.
  const afterLock = NOW + lib.UNSEAL_LOCKOUT_MS + 1
  lib.recordFreshOtpAuth(deps.store, 'user-a', afterLock)

  const first = lib.handleUnseal({ ...deps, authId: 'user-a', recoveryKey: wrongKey, nowMs: afterLock })
  assert.equal(first.status, 500)
  assert.deepEqual(first.body, { code: 'unseal_failed' })
  assert.equal(record.get('failed_unseal_attempts'), 1)
  assert.equal(record.get('unseal_locked_until'), '')

  for (let attempt = 2; attempt <= 4; attempt++) {
    const res = lib.handleUnseal({ ...deps, authId: 'user-a', recoveryKey: wrongKey, nowMs: afterLock })
    assert.equal(res.status, 500)
    assert.deepEqual(res.body, { code: 'unseal_failed' })
    assert.equal(record.get('failed_unseal_attempts'), attempt)
  }

  const fifth = lib.handleUnseal({ ...deps, authId: 'user-a', recoveryKey: wrongKey, nowMs: afterLock })
  assert.equal(fifth.status, 429)
  assert.equal(fifth.body.code, 'unseal_locked')
  assert.ok(Date.parse(record.get('unseal_locked_until')) > afterLock)
})

// --- wyłączenie ---------------------------------------------------------------

test('disable czyści auto_blob, a kolejny unseal daje 404', () => {
  const record = backup('user-a')
  const deps = makeDeps([record])
  lib.recordFreshOtpAuth(deps.store, 'user-a', NOW)
  assert.equal(lib.handleSeal({ ...deps, authId: 'user-a', payload: 'sekret' }).status, 200)

  const disabled = lib.handleDisable({ ...deps, authId: 'user-a' })
  assert.equal(disabled.status, 200)
  assert.deepEqual(disabled.body, { ok: true, autoRecoveryEnabled: false })
  assert.equal(record.get('auto_blob'), '')
  assert.equal(record.get('auto_recovery_enabled'), false)

  lib.recordFreshOtpAuth(deps.store, 'user-a', NOW)
  const res = lib.handleUnseal({ ...deps, authId: 'user-a' })
  assert.equal(res.status, 404)
  assert.deepEqual(res.body, { code: 'backup_not_found' })
})

// --- klucz odzyskiwania -------------------------------------------------------

test('kopia jest szyfrowana kluczem osoby, nie kluczem głównym (ADR-0120)', () => {
  const alice = backup('user-a')
  const bob = backup('user-b')
  const deps = makeDeps([alice, bob])
  assert.equal(lib.handleSeal({ ...deps, authId: 'user-a', payload: 'kod-A' }).status, 200)
  assert.equal(lib.handleSeal({ ...deps, authId: 'user-b', payload: 'kod-B' }).status, 200)

  const info = 'ordynariat-chat-auto-recovery-v1|user-a'
  const expected = hmac(info + '\u0001', RECOVERY_KEY).slice(0, 32) // HKDF-Expand, RFC 5869 § 2.3
  assert.equal(lib.userRecoveryKey(hmac, RECOVERY_KEY, 'user-a'), expected)
  assert.equal(cryptoAdapter.decrypt(alice.get('auto_blob'), expected), 'kod-A')
  assert.throws(() => cryptoAdapter.decrypt(alice.get('auto_blob'), RECOVERY_KEY))

  // Szyfrogram Alicji podłożony Bobowi nie otwiera się jego kluczem.
  bob.set('auto_blob', alice.get('auto_blob'))
  lib.recordFreshOtpAuth(deps.store, 'user-b', NOW)
  const res = lib.handleUnseal({ ...deps, authId: 'user-b' })
  assert.equal(res.status, 500)
  assert.deepEqual(res.body, { code: 'unseal_failed' })
})

test('klucz główny liczy się w całości, także powyżej 32 znaków', () => {
  const start = 'x'.repeat(32)
  assert.notEqual(
    lib.userRecoveryKey(hmac, start + 'a', 'user-a'),
    lib.userRecoveryKey(hmac, start + 'b', 'user-a'),
  )
})

test('brak lub krótki CHAT_E2EE_KEK_V1 daje 503', () => {
  const record = backup('user-a', { auto_blob: 'blob', auto_recovery_enabled: true })
  const noKey = makeDeps([record], { recoveryKey: '' })
  lib.recordFreshOtpAuth(noKey.store, 'user-a', NOW)
  assert.equal(lib.handleSeal({ ...noKey, authId: 'user-a', payload: 'x' }).status, 503)
  assert.equal(lib.handleUnseal({ ...noKey, authId: 'user-a' }).status, 503)

  const shortKey = makeDeps([record], { recoveryKey: 'too-short' })
  lib.recordFreshOtpAuth(shortKey.store, 'user-a', NOW)
  assert.equal(lib.handleSeal({ ...shortKey, authId: 'user-a', payload: 'x' }).status, 503)
  assert.equal(lib.handleUnseal({ ...shortKey, authId: 'user-a' }).status, 503)

  assert.equal(lib.normalizeRecoveryKey(null), null)
  assert.equal(lib.normalizeRecoveryKey('  '), null)
  assert.equal(lib.normalizeRecoveryKey('x'.repeat(31)), null)
  assert.equal(lib.normalizeRecoveryKey('x'.repeat(32)), 'x'.repeat(32))
  assert.equal(lib.normalizeRecoveryKey('  ' + 'y'.repeat(40)), 'y'.repeat(40))
})

// --- walidacja payloadu i kopii ----------------------------------------------

test('seal waliduje payload (niepusty string, max 4000) i istnienie kopii', () => {
  const deps = makeDeps([backup('user-a')])
  for (const payload of ['', 42, null, 'x'.repeat(lib.MAX_PAYLOAD_LENGTH + 1)]) {
    const res = lib.handleSeal({ ...deps, authId: 'user-a', payload })
    assert.equal(res.status, 400)
    assert.deepEqual(res.body, { code: 'invalid_payload' })
  }

  const noBackup = makeDeps([])
  const res = lib.handleSeal({ ...noBackup, authId: 'user-a', payload: 'x' })
  assert.equal(res.status, 404)
  assert.deepEqual(res.body, { code: 'backup_not_found' })
})
