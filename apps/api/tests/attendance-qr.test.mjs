// Kod QR obecności (Z-24): wartość zeskanowana musi zgadzać się z tokenem sprawdzenia.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { tokenMatches } = require('../hooks/lib/attendanceQr.js')

test('tokenMatches: zgodny kod przechodzi, obcy i pusty nie', () => {
  const token = 'abc123def456'
  assert.equal(tokenMatches(token, token), true)
  assert.equal(tokenMatches(token, ` ${token} `), true)
  assert.equal(tokenMatches(token, 'abc123def457'), false)
  assert.equal(tokenMatches(token, ''), false)
  assert.equal(tokenMatches(token, null), false)
  assert.equal(tokenMatches('', ''), false)
  assert.equal(tokenMatches('', token), false)
  assert.equal(tokenMatches(token, '.'), true)
  assert.equal(tokenMatches(token, ' . '), true)
  assert.equal(tokenMatches(token, '..'), false)
  assert.equal(tokenMatches('', '.'), false)
})
