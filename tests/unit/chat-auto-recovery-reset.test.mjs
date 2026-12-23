// #743: reset tożsamości czatu (nowy `blob` kopii klucza) musi czyścić stare
// warstwy odzysku: auto_blob, flagę, licznik/blokadę unseal i kopia passkey.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import lib from '../../apps/api/hooks/lib/chatAutoRecovery.js'

function record(data = {}) {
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

const backup = (overrides = {}) =>
  record({
    blob: 'stary-blob',
    auto_blob: 'zapieczetowany-autoblob',
    auto_recovery_enabled: true,
    failed_unseal_attempts: 3,
    unseal_locked_until: '2026-12-22T10:15:00.000Z',
    passkey_blob: 'passkey-blob',
    passkey_credential_id: 'cred-1',
    ...overrides,
  })

test('nowy blob czyści auto-odzysk, licznik, blokadę i kopię passkey', () => {
  const current = backup({ blob: 'nowy-blob' })
  const original = backup()

  assert.equal(lib.clearStaleRecoveryOnBlobChange(current, original), true)
  assert.equal(current.get('auto_blob'), '')
  assert.equal(current.get('auto_recovery_enabled'), false)
  assert.equal(current.get('failed_unseal_attempts'), 0)
  assert.equal(current.get('unseal_locked_until'), '')
  assert.equal(current.get('passkey_blob'), '')
  assert.equal(current.get('passkey_credential_id'), '')
})

test('ten sam blob nic nie czyści', () => {
  const current = backup()
  const original = backup()

  assert.equal(lib.clearStaleRecoveryOnBlobChange(current, original), false)
  assert.equal(current.get('auto_blob'), 'zapieczetowany-autoblob')
  assert.equal(current.get('auto_recovery_enabled'), true)
  assert.equal(current.get('failed_unseal_attempts'), 3)
  assert.equal(current.get('passkey_blob'), 'passkey-blob')
})

test('nowy passkey w tym samym żądaniu zostaje, reszta warstw znika', () => {
  const current = backup({ blob: 'nowy-blob', passkey_blob: 'nowy-passkey', passkey_credential_id: 'cred-2' })
  const original = backup()

  assert.equal(lib.clearStaleRecoveryOnBlobChange(current, original), true)
  assert.equal(current.get('auto_blob'), '')
  assert.equal(current.get('auto_recovery_enabled'), false)
  assert.equal(current.get('passkey_blob'), 'nowy-passkey')
  assert.equal(current.get('passkey_credential_id'), 'cred-2')
})
