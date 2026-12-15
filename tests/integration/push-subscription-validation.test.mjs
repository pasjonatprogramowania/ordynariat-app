// S-12 (#290): push_subscriptions przyjmuje tylko HTTPS do usług push przeglądarek
// i poprawne klucze — push-worker nie może wysyłać żądań w sieć wewnętrzną.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'

const P256DH = 'B' + 'Pq3x'.repeat(21) + 'Pq'
const AUTH = 'k7Qm2'.repeat(4) + 'xY'

const server = await ensureTestServer({ port: 8133, env: { TZ: 'UTC' } })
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
  return { status: r.status, body: txt ? JSON.parse(txt) : null }
}

const created = await api('POST', '/api/collections/users/records', su, {
  email: `push-${uid()}@example.com`,
  password: 'haslo-testowe-12345',
  passwordConfirm: 'haslo-testowe-12345',
  verified: true,
  role: 'user',
})
assert.equal(created.status, 200, JSON.stringify(created.body))
const userId = created.body.id
const imp = await api('POST', `/api/collections/users/impersonate/${userId}`, su)
assert.equal(imp.status, 200, JSON.stringify(imp.body))
const token = imp.body.token

const subscribe = (extra) =>
  api('POST', '/api/collections/push_subscriptions/records', token, {
    user: userId,
    endpoint: `https://fcm.googleapis.com/fcm/send/${uid()}`,
    p256dh: P256DH,
    auth: AUTH,
    ...extra,
  })

test('subskrypcja usługi push przeglądarki z poprawnymi kluczami jest przyjęta', async () => {
  const r = await subscribe({})
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const firefox = await subscribe({ endpoint: `https://updates.push.services.mozilla.com/wpush/v2/${uid()}` })
  assert.equal(firefox.status, 200, JSON.stringify(firefox.body))
})

test('adres spoza usług push, w sieci wewnętrznej albo bez HTTPS jest odrzucony', async () => {
  for (const endpoint of [
    'https://169.254.169.254/latest/meta-data/',
    'https://127.0.0.1/hook',
    'https://10.0.0.5/hook',
    'https://localhost/hook',
    'http://api:8090/api/health',
    'http://fcm.googleapis.com/fcm/send/x',
    'https://push.example.org/sub/1',
    'https://fcm.googleapis.com.evil.example/x',
    'https://fcm.googleapis.com:8443/fcm/send/x',
  ]) {
    const r = await subscribe({ endpoint })
    assert.equal(r.status, 400, `${endpoint}: ${r.status} ${JSON.stringify(r.body)}`)
  }
})

test('niepoprawne klucze są odrzucone', async () => {
  assert.equal((await subscribe({ p256dh: 'p256dh-test' })).status, 400)
  assert.equal((await subscribe({ auth: 'auth-test' })).status, 400)
})

test('zmiana adresu istniejącej subskrypcji na adres wewnętrzny jest odrzucona', async () => {
  const r = await subscribe({})
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const patched = await api('PATCH', `/api/collections/push_subscriptions/records/${r.body.id}`, token, {
    endpoint: 'https://169.254.169.254/latest/meta-data/',
  })
  assert.equal(patched.status, 400, JSON.stringify(patched.body))
})
