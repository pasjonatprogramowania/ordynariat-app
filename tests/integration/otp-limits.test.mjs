// B-08: limity wysyłki kodu (1/60 s i 5/godzinę na adres).
// Dwa serwery: A (domyślne progi) do testu okna 60 s, B (OTP_COOLDOWN_SECONDS=0)
// do testu limitu godzinowego bez czekania.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'

const A = await ensureTestServer({
  port: 8092,
  env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1027', SMTP_TLS: 'false' },
})
after(() => A.cleanup())
const B = await ensureTestServer({
  port: 8093,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1027',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    // Mechanizm limitu godzinowego testujemy małym progiem (domyślnie 60, ADR-0056).
    OTP_MAX_PER_HOUR: '5',
  },
})
after(() => B.cleanup())
const sink = await startSink(1027)
after(() => sink.stop())

const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL || 'admin@example.com'
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345'

async function adminToken(base) {
  // B-02: limiter `*:auth` (2 logowania / 3 s) jest aktywny — przy 429 czekamy.
  for (let i = 0; i < 8; i++) {
    const r = await fetch(`${base}/api/collections/_superusers/auth-with-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    })
    if (r.status !== 429) {
      assert.equal(r.status, 200)
      return (await r.json()).token
    }
    await new Promise((res) => setTimeout(res, 600))
  }
  assert.fail('logowanie superusera ciągle 429 po retry')
}

const uid = () => `${Date.now().toString(36)}${process.pid.toString(36)}`

async function countOtpRows(base, email) {
  const t = await adminToken(base)
  const r = await fetch(
    `${base}/api/collections/email_messages/records?filter=${encodeURIComponent(`to='${email}' && template='otp'`)}`,
    { headers: { Authorization: t } },
  )
  assert.equal(r.status, 200)
  return (await r.json()).totalItems
}

test('limity — pierwsze żądanie przechodzi (B-08)', async () => {
  const r = await fetch(`${A.base}/api/collections/users/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `lim-a-${uid()}@example.com` }),
  })
  assert.equal(r.status, 200)
})

test('limity — natychmiastowe drugie żądanie dla tego adresu to 429 (B-08)', async () => {
  const email = `lim-b-${uid()}@example.com`
  assert.equal(
    (
      await fetch(`${A.base}/api/collections/users/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
    ).status,
    200,
  )
  const r2 = await fetch(`${A.base}/api/collections/users/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  assert.equal(r2.status, 429)
})

test('limity — inny adres w tym samym czasie przechodzi (B-08)', async () => {
  const tag = uid()
  assert.equal(
    (
      await fetch(`${A.base}/api/collections/users/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `lim-c1-${tag}@example.com` }),
      })
    ).status,
    200,
  )
  // Drugi adres też przeszedłby, ale limit 60 s dotyczy pierwszego adresu.
  // Ten test dowodzi, że limit jest per e-mail: oba pierwsze żądania mają 200.
  assert.equal(
    (
      await fetch(`${A.base}/api/collections/users/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `lim-c2-${tag}@example.com` }),
      })
    ).status,
    200,
  )
})

test('limity — szóste żądanie w godzinie to 429, wierszy jest 5 (B-08)', async () => {
  const email = `lim-h-${uid()}@example.com`
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${B.base}/api/collections/users/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    })
    assert.equal(r.status, 200, `żądanie ${i + 1} przechodzi (cooldown=0)`)
  }
  const r6 = await fetch(`${B.base}/api/collections/users/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  assert.equal(r6.status, 429)
  assert.equal(await countOtpRows(B.base, email), 5)
})
