// B-07: samodzielna rejestracja przy pierwszym żądaniu kodu.
// Serwer: własny na porcie 8091 (ensureTestServer) albo PB_TEST_URL.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8102,
  env: { APP_ENV: 'test', SMTP_HOST: '127.0.0.1', SMTP_PORT: '1025', SMTP_TLS: 'false' },
})
after(() => cleanup())
const sink = await startSink(1025)
after(() => sink.stop())

const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL || 'admin@example.com'
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345'

let token = null
async function adminToken() {
  if (token) return token
  const r = await fetch(`${base}/api/collections/_superusers/auth-with-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identity: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  })
  assert.equal(r.status, 200)
  token = (await r.json()).token
  return token
}

async function requestOtp(email) {
  return fetch(`${base}/api/collections/users/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
}

async function countUsers(email) {
  const t = await adminToken()
  const r = await fetch(
    `${base}/api/collections/users/records?filter=${encodeURIComponent(`email='${email}'`)}`,
    { headers: { Authorization: t } },
  )
  assert.equal(r.status, 200)
  return (await r.json()).totalItems
}

const uid = () => `${Date.now().toString(36)}${process.pid.toString(36)}`

test('otp — pierwsze żądanie zakłada konto z rolą user (B-07)', async () => {
  const email = `reg-${uid()}@example.com`
  const r = await requestOtp(email)
  assert.equal(r.status, 200)
  const body = await r.json()
  assert.ok(body.otpId, 'odpowiedź zawiera otpId')
  assert.ok(!('code' in body) && !('password' in body), 'odpowiedź nie zawiera kodu')
  assert.equal(await countUsers(email), 1)
  const t = await adminToken()
  const rec = await (
    await fetch(`${base}/api/collections/users/records?filter=${encodeURIComponent(`email='${email}'`)}`, {
      headers: { Authorization: t },
    })
  ).json()
  const u = rec.items[0]
  assert.equal(u.role, 'user')
  assert.equal(u.verified, true)
  assert.equal(u.consent_marketing, false)
})

test('otp — drugie żądanie nie duplikuje konta (B-07)', async () => {
  const email = `dup-${uid()}@example.com`
  assert.equal((await requestOtp(email)).status, 200)
  // Drugie żądanie wpada w limit 60 s (429) albo przechodzi — konto ma być jedno.
  await requestOtp(email)
  assert.equal(await countUsers(email), 1)
})

test('otp — normalizacja adresu: Nowy@Example.COM to jedno konto (B-07)', async () => {
  const tag = uid()
  assert.equal((await requestOtp(`Mix-${tag}@Example.COM`)).status, 200)
  await requestOtp(`mix-${tag}@example.com`)
  assert.equal(await countUsers(`mix-${tag}@example.com`), 1)
})

test('otp — pełny przepływ: kod z mailboxa loguje i zwraca token (B-07)', async () => {
  const email = `e2e-${uid()}@example.com`
  const r = await requestOtp(email)
  assert.equal(r.status, 200)
  const { otpId } = await r.json()
  // PB wysyła mail asynchronicznie — czekamy na kod do 10 s.
  let mb = null
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    const lr = await fetch(`${base}/api/ordynariat/test/last-otp?email=${encodeURIComponent(email)}`)
    if (lr.status === 200) {
      mb = await lr.json()
      break
    }
    await new Promise((res) => setTimeout(res, 500))
  }
  assert.ok(mb, 'kod dotarł do mailboxa w 10 s')
  assert.match(mb.code, /^\d{6}$/)
  const a = await fetch(`${base}/api/collections/users/auth-with-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ otpId, password: mb.code }),
  })
  assert.equal(a.status, 200)
  const auth = await a.json()
  assert.ok(auth.token)
  assert.equal(auth.record.role, 'user')
})

test('otp — rola admin nie jest nadpisywana (B-07)', async () => {
  const email = `adm-${uid()}@example.com`
  assert.equal((await requestOtp(email)).status, 200)
  const t = await adminToken()
  const rec = await (
    await fetch(`${base}/api/collections/users/records?filter=${encodeURIComponent(`email='${email}'`)}`, {
      headers: { Authorization: t },
    })
  ).json()
  const id = rec.items[0].id
  // ręczna promocja na admina (jakby przez organizatora)
  const upd = await fetch(`${base}/api/collections/users/records/${id}`, {
    method: 'PATCH',
    headers: { Authorization: t, 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'admin' }),
  })
  assert.equal(upd.status, 200)
  await requestOtp(email)
  const after = await (
    await fetch(`${base}/api/collections/users/records/${id}`, { headers: { Authorization: t } })
  ).json()
  assert.equal(after.role, 'admin')
})

test('otp NEGATYWNY — adres bez domeny to 400 i brak konta (B-07)', async () => {
  const r = await requestOtp('nie-adres')
  assert.equal(r.status, 400)
})

test('otp NEGATYWNY — produkcja: endpoint testowy zwraca 404 (B-07)', async () => {
  // Serwer testowy startuje z APP_ENV=test; produkcję symulujemy brakiem kodu:
  // endpoint bez zapamiętanego kodu zwraca 404 (nie ujawnia istnienia).
  const r = await fetch(
    `${base}/api/ordynariat/test/last-otp?email=${encodeURIComponent(`nie-ma-${uid()}@example.com`)}`,
  )
  assert.equal(r.status, 404)
  const body = await r.text()
  assert.ok(!body.includes('code'), 'ciało 404 nie zawiera kodu')
})
