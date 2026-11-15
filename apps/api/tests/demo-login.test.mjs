// Konta demo: normalizacja adresu, allowlista dwóch kont i 5-cyfrowy kod.
// Test czystych funkcji — bez Dockera i bez PocketBase.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  DEMO_CODE,
  normalizeEmail,
  isDemoEmail,
  roleForDemoEmail,
  isDemoCode,
} = require('../hooks/lib/demo-accounts.js')

test('normalizeEmail: trim i małe litery', () => {
  assert.equal(normalizeEmail('  Demo@User.PL '), 'demo@user.pl')
  assert.equal(normalizeEmail(null), '')
  assert.equal(normalizeEmail(undefined), '')
})

test('isDemoEmail: demo@user.pl, demo@admin.pl i demo@opiekun.pl (case-insensitive)', () => {
  for (const email of ['demo@user.pl', 'DEMO@USER.PL', ' demo@admin.pl ', 'Demo@Opiekun.PL']) {
    assert.equal(isDemoEmail(email), true, email)
  }
  for (const email of ['demo@example.com', 'user@demo.pl', 'demo@user.pl.evil', '', null, undefined]) {
    assert.equal(isDemoEmail(email), false, String(email))
  }
})

test('roleForDemoEmail: user, admin i opiekun według adresu', () => {
  assert.equal(roleForDemoEmail('demo@user.pl'), 'user')
  assert.equal(roleForDemoEmail(' Demo@Admin.PL '), 'admin')
  assert.equal(roleForDemoEmail('demo@opiekun.pl'), 'opiekun')
  assert.equal(roleForDemoEmail('inny@example.com'), null)
})

test('isDemoCode: dokładnie 12345, także jako liczba lub z białymi znakami', () => {
  assert.equal(DEMO_CODE, '12345')
  assert.equal(isDemoCode('12345'), true)
  assert.equal(isDemoCode(' 12345 '), true)
  assert.equal(isDemoCode(12345), true)
  for (const code of ['1234', '123456', '12346', '12345x', '', null, undefined]) {
    assert.equal(isDemoCode(code), false, String(code))
  }
})
