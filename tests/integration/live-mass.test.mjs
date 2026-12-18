// ADR-0105 (#583, część D): transmisja tłumaczenia mszy - hooki PocketBase dla Icecasta.
// Token nadawcy tylko dla admina/superadmina; bilet słuchacza dla zalogowanego; Icecast
// pyta o nie przez stream_auth / listener_add. Odpowiedzi muszą nieść nagłówek
// `icecast-auth-user: 1` tylko przy zgodzie.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'

const SECRET = 'sekret-testowy-transmisji-mszy-0123456789'
// Icecast nieosiągalny (port zamknięty): status musi być „brak transmisji”, nie błąd.
const server = await ensureTestServer({
  port: 8137,
  env: { TZ: 'UTC', LIVE_MASS_SECRET: SECRET, LIVE_MASS_ICECAST_URL: 'http://127.0.0.1:9' },
})
after(() => server.cleanup())
const base = server.base
const su = await superToken(base)

const api = async (method, path, token, body) => {
  const r = await fetch(base + path, {
    method,
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: token } : {}),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const txt = await r.text()
  return { status: r.status, headers: r.headers, body: txt ? JSON.parse(txt) : null }
}

/** Icecast wysyła formularz x-www-form-urlencoded. */
const icecast = async (path, fields) => {
  const r = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
  })
  await r.text()
  return { status: r.status, granted: r.headers.get('icecast-auth-user') === '1' }
}

async function makeUser(role) {
  const created = await api('POST', '/api/collections/users/records', su, {
    email: `msza-${role}-${uid()}@example.com`,
    password: 'haslo-testowe-12345',
    passwordConfirm: 'haslo-testowe-12345',
    verified: true,
    role: 'user',
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  if (role !== 'user') {
    const patched = await api('PATCH', `/api/collections/users/records/${created.body.id}`, su, { role })
    assert.equal(patched.status, 200, JSON.stringify(patched.body))
  }
  const imp = await api('POST', `/api/collections/users/impersonate/${created.body.id}`, su)
  assert.equal(imp.status, 200, JSON.stringify(imp.body))
  return imp.body.token
}

const admin = await makeUser('admin')
const guardian = await makeUser('opiekun')
const pilgrim = await makeUser('user')

test('token nadawcy: tylko admin i superuser; opiekun, pielgrzym i gość dostają odmowę', async () => {
  for (const token of [admin, su]) {
    const r = await api('POST', '/api/ordynariat/live-mass/broadcaster-token', token, {})
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.match(r.body.token, /^source\./)
    assert.equal(r.body.mount, '/msza.mp3')
    assert.equal(r.headers.get('cache-control'), 'no-store')
  }
  assert.equal((await api('POST', '/api/ordynariat/live-mass/broadcaster-token', guardian, {})).status, 403)
  assert.equal((await api('POST', '/api/ordynariat/live-mass/broadcaster-token', pilgrim, {})).status, 403)
  assert.equal((await api('POST', '/api/ordynariat/live-mass/broadcaster-token', null, {})).status, 401)
})

test('bilet słuchacza: zalogowany dostaje adres strumienia, gość 401', async () => {
  const r = await api('POST', '/api/ordynariat/live-mass/ticket', pilgrim, {})
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.match(r.body.streamUrl, /^\/live\/msza\.mp3\?ticket=listener\./)
  assert.equal((await api('POST', '/api/ordynariat/live-mass/ticket', null, {})).status, 401)
})

test('Icecast stream_auth: wpuszcza tylko token nadawcy na punkt montowania mszy', async () => {
  const { body } = await api('POST', '/api/ordynariat/live-mass/broadcaster-token', admin, {})
  const ticket = (await api('POST', '/api/ordynariat/live-mass/ticket', pilgrim, {})).body.ticket
  const path = '/api/ordynariat/live-mass/icecast/source-auth'
  assert.deepEqual(
    await icecast(path, { action: 'stream_auth', mount: '/msza.mp3', user: 'source', pass: body.token }),
    {
      status: 200,
      granted: true,
    },
  )
  for (const fields of [
    { action: 'stream_auth', mount: '/msza.mp3', user: 'source', pass: ticket },
    { action: 'stream_auth', mount: '/msza.mp3', user: 'source', pass: `${body.token}x` },
    { action: 'stream_auth', mount: '/inny.mp3', user: 'source', pass: body.token },
    { action: 'stream_auth', mount: '/msza.mp3', user: 'source', pass: '' },
  ]) {
    const r = await icecast(path, fields)
    assert.equal(r.granted, false, JSON.stringify({ ...fields, pass: fields.pass.slice(0, 8) }))
  }
})

test('Icecast listener_add: wpuszcza tylko z ważnym biletem w adresie', async () => {
  const ticket = (await api('POST', '/api/ordynariat/live-mass/ticket', pilgrim, {})).body.ticket
  const source = (await api('POST', '/api/ordynariat/live-mass/broadcaster-token', admin, {})).body.token
  const path = '/api/ordynariat/live-mass/icecast/listener-auth'
  const ok = await icecast(path, {
    action: 'listener_add',
    mount: `/msza.mp3?ticket=${encodeURIComponent(ticket)}`,
  })
  assert.deepEqual(ok, { status: 200, granted: true })
  for (const mount of ['/msza.mp3', `/msza.mp3?ticket=${source}`, `/msza.mp3?ticket=${ticket}x`]) {
    assert.equal((await icecast(path, { action: 'listener_add', mount })).granted, false, mount.slice(0, 30))
  }
})

test('status bez działającego Icecasta to brak transmisji (publiczny, bez logowania)', async () => {
  const r = await api('GET', '/api/ordynariat/live-mass/status', null)
  assert.equal(r.status, 200)
  assert.deepEqual(r.body, { live: false, mode: 'machine' })
})
