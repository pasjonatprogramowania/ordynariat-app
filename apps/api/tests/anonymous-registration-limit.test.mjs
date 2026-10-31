// Issue #187: testy czystej funkcji limitera anonimowych zapisów (bez Dockera).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const limiter = require('../hooks/lib/anonymousRegistrationLimit.js')

const NOW = Date.parse('2027-08-10T12:00:00.000Z')
const allow = limiter.allowAnonymousRegistration

beforeEach(() => {
  limiter.resetAnonymousRegistrationLimit()
})

test('5 zapisów z jednego IP przechodzi, szósty jest odrzucany', () => {
  for (let i = 0; i < limiter.MAX_PER_IP; i++) {
    assert.equal(allow('ip-a', `osoba${i}@example.com`, NOW), true, `próba ${i + 1}`)
  }
  assert.equal(allow('ip-a', 'osoba6@example.com', NOW), false)
})

test('3 zapisy na ten sam e-mail przechodzą, czwarty jest odrzucany', () => {
  for (let i = 0; i < limiter.MAX_PER_EMAIL; i++) {
    assert.equal(allow(`ip-${i}`, 'powracajacy@example.com', NOW), true, `próba ${i + 1}`)
  }
  assert.equal(allow('ip-inne', 'powracajacy@example.com', NOW), false)
})

test('różne IP i e-maile nie dzielą licznika', () => {
  assert.equal(allow('ip-1', 'a@example.com', NOW), true)
  assert.equal(allow('ip-2', 'b@example.com', NOW), true)
  assert.equal(allow('ip-2', 'a@example.com', NOW), true)
})

test('po upływie godziny limit znów pozwala', () => {
  for (let i = 0; i < limiter.MAX_PER_IP; i++) allow('ip-a', `x${i}@example.com`, NOW)
  assert.equal(allow('ip-a', 'nowy@example.com', NOW + limiter.WINDOW_MS - 1), false)
  assert.equal(allow('ip-a', 'nowy@example.com', NOW + limiter.WINDOW_MS + 1), true)
})

test('pusty e-mail pomija limit e-mail, ale liczy IP', () => {
  for (let i = 0; i < limiter.MAX_PER_IP; i++) {
    assert.equal(allow('ip-a', '', NOW), true, `próba ${i + 1}`)
  }
  assert.equal(allow('ip-a', '', NOW), false)
  assert.equal(allow('ip-b', '', NOW), true)
})

test('reset czyści licznik (testy i reload)', () => {
  for (let i = 0; i < limiter.MAX_PER_IP; i++) allow('ip-a', `y${i}@example.com`, NOW)
  assert.equal(allow('ip-a', 'z@example.com', NOW), false)
  limiter.resetAnonymousRegistrationLimit()
  assert.equal(allow('ip-a', 'z@example.com', NOW), true)
})
