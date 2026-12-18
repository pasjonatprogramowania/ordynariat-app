// ADR-0105 (#583, część D): bilety słuchacza i tokeny nadawcy transmisji mszy (HMAC),
// odpowiedzi dla `stream_auth` / `listener_add` Icecasta i status z `status-json.xsl`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const lib = require('../hooks/lib/liveMass.js')
const hmac = (text, secret) => createHmac('sha256', secret).update(text).digest('hex')
const SECRET = 'x'.repeat(32)
const NOW = 1_800_000_000

test('token nadawcy przechodzi weryfikację tylko jako źródło, przed wygaśnięciem', () => {
  const token = lib.signToken(hmac, SECRET, 'source', 'admin1', NOW + 60)
  assert.deepEqual(lib.verifyToken(hmac, SECRET, token, 'source', NOW), {
    kind: 'source',
    sub: 'admin1',
    exp: NOW + 60,
  })
  assert.equal(lib.verifyToken(hmac, SECRET, token, 'listener', NOW), null, 'token nadawcy nie jest biletem')
  assert.equal(lib.verifyToken(hmac, SECRET, token, 'source', NOW + 61), null, 'wygasły')
  assert.equal(lib.verifyToken(hmac, 'y'.repeat(32), token, 'source', NOW), null, 'inny sekret')
})

test('podrobiony lub zniekształcony token jest odrzucany', () => {
  const token = lib.signToken(hmac, SECRET, 'listener', 'u1', NOW + 60)
  const [kind, sub, exp, sig] = token.split('.')
  assert.equal(lib.verifyToken(hmac, SECRET, [kind, 'u2', exp, sig].join('.'), 'listener', NOW), null)
  assert.equal(
    lib.verifyToken(hmac, SECRET, [kind, sub, String(NOW + 9999), sig].join('.'), 'listener', NOW),
    null,
  )
  for (const bad of ['', 'a.b.c', 'listener.u1.notanumber.abc', null, undefined, 42]) {
    assert.equal(lib.verifyToken(hmac, SECRET, bad, 'listener', NOW), null, String(bad))
  }
})

test('brak lub za krótki sekret = brak tokenów (funkcja wyłączona, a nie podpis pustym kluczem)', () => {
  assert.throws(() => lib.signToken(hmac, '', 'source', 'a', NOW), /LIVE_MASS_SECRET/)
  assert.throws(() => lib.signToken(hmac, 'short', 'source', 'a', NOW), /LIVE_MASS_SECRET/)
  assert.equal(lib.verifyToken(hmac, '', 'source.a.1.x', 'source', NOW), null)
})

test('bilet słuchacza z adresu punktu montowania Icecasta', () => {
  assert.equal(lib.ticketFromMount('/msza.mp3?ticket=listener.u1.123.abc'), 'listener.u1.123.abc')
  assert.equal(lib.ticketFromMount('/msza.mp3?x=1&ticket=t%2Eu'), 't.u')
  assert.equal(lib.ticketFromMount('/msza.mp3'), '')
  assert.equal(lib.ticketFromMount(undefined), '')
})

test('tylko punkt montowania transmisji mszy jest obsługiwany', () => {
  assert.equal(lib.isLiveMount('/msza.mp3'), true)
  assert.equal(lib.isLiveMount('/msza.mp3?ticket=a'), true)
  assert.equal(lib.isLiveMount('/inny.mp3'), false)
  assert.equal(lib.isLiveMount(''), false)
})

test('status: na żywo tylko, gdy Icecast ma źródło na punkcie montowania mszy', () => {
  const one = { icestats: { source: { listenurl: 'http://icecast:8000/msza.mp3', listeners: 3 } } }
  const many = {
    icestats: {
      source: [{ listenurl: 'http://x/inne.mp3' }, { listenurl: 'http://x/msza.mp3', listeners: 1 }],
    },
  }
  assert.deepEqual(lib.statusFromIcecast(one), { live: true, listeners: 3, mode: 'machine' })
  assert.deepEqual(lib.statusFromIcecast(many), { live: true, listeners: 1, mode: 'machine' })
  assert.deepEqual(lib.statusFromIcecast({ icestats: {} }), {
    live: false,
    listeners: 0,
    mode: 'machine',
  })
  assert.deepEqual(lib.statusFromIcecast(null), { live: false, listeners: 0, mode: 'machine' })
})

test('status: tryb voice z nagłówka Ice-Genre, nieznany lub brak = machine', () => {
  const source = (genre) => ({
    icestats: {
      source: { listenurl: 'http://x/msza.mp3', listeners: 2, ...(genre === undefined ? {} : { genre }) },
    },
  })
  assert.equal(lib.statusFromIcecast(source('voice')).mode, 'voice')
  assert.equal(lib.statusFromIcecast(source('machine')).mode, 'machine')
  assert.equal(lib.statusFromIcecast(source('inny')).mode, 'machine')
  assert.equal(lib.statusFromIcecast(source(undefined)).mode, 'machine')
})

test('kto może nadawać: tylko admin i superadmin', () => {
  assert.equal(lib.canBroadcast({ role: 'admin', isSuperadmin: false }), true)
  assert.equal(lib.canBroadcast({ role: 'user', isSuperadmin: true }), true)
  for (const role of ['user', 'opiekun', ''])
    assert.equal(lib.canBroadcast({ role, isSuperadmin: false }), false)
})
