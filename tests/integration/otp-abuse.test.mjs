import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8098,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1033',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    OTP_MAX_PER_HOUR: '1000',
    OTP_ABUSE_THRESHOLD: '15',
    PB_RATE_OTP_PER_HOUR: '1000',
    PB_RATE_AUTH_OTP_PER_HOUR: '1000',
  },
})
after(() => cleanup())
const sink = await startSink(1033)
after(() => sink.stop())

const uid = () =>
  `${Date.now().toString(36)}${process.pid.toString(36)}${Math.random().toString(36).slice(2, 6)}`

async function requestOtp(email) {
  const response = await fetch(`${base}/api/collections/users/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  return { status: response.status, body: await response.json().catch(() => null) }
}

async function failAuth(otpId) {
  const response = await fetch(`${base}/api/collections/users/auth-with-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ otpId, password: '000000' }),
  })
  return response.status
}

test('R-08: dwóch użytkowników za jednym NAT-em dostaje kod', async () => {
  const tag = uid()
  const first = await requestOtp(`nat-a-${tag}@example.com`)
  const second = await requestOtp(`nat-b-${tag}@example.com`)
  assert.equal(first.status, 200)
  assert.equal(second.status, 200)
  assert.ok(first.body.otpId)
  assert.ok(second.body.otpId)
})

test('R-08: 15 nieudanych prób tworzy zdarzenie otp_abuse bez danych wrażliwych', async () => {
  const email = `abuse-${uid()}@example.com`
  for (let i = 0; i < 15; i += 1) {
    const requested = await requestOtp(email)
    assert.equal(requested.status, 200, `request ${i}`)
    await failAuth(requested.body.otpId)
  }
  const admin = await superToken(base)
  const response = await fetch(
    `${base}/api/collections/security_events/records?filter=${encodeURIComponent("type = 'otp_abuse'")}&perPage=200`,
    { headers: { Authorization: admin } },
  )
  assert.equal(response.status, 200)
  const body = await response.json()
  const event = body.items.find((row) => row.type === 'otp_abuse' && row.count >= 15)
  assert.ok(event, JSON.stringify(body.items.slice(0, 3)))
  assert.match(String(event.email_masked), /^.\*\*\*@example\.com$/)
  assert.match(String(event.ip_hash), /^[a-f0-9]{64}$/)
  const json = JSON.stringify(event)
  assert.equal(json.includes(email), false)
  assert.equal(json.includes('000000'), false)
})

test('R-08: udane logowanie zeruje licznik nieudanych prób', async () => {
  const email = `reset-${uid()}@example.com`
  for (let i = 0; i < 15; i += 1) {
    const requested = await requestOtp(email)
    assert.equal(requested.status, 200, `request ${i}`)
  }
  const admin = await superToken(base)
  const before = await fetch(
    `${base}/api/collections/security_events/records?filter=${encodeURIComponent(
      `type = 'otp_abuse' && email_masked = '${email.charAt(0)}***@example.com'`,
    )}&perPage=50`,
    { headers: { Authorization: admin } },
  )
  const beforeBody = await before.json()
  assert.ok(
    beforeBody.items.some((row) => row.count >= 15),
    JSON.stringify(beforeBody.items),
  )

  await loginAs(base, email)

  const after = await fetch(
    `${base}/api/collections/security_events/records?filter=${encodeURIComponent(
      `type = 'otp_abuse' && email_masked = '${email.charAt(0)}***@example.com'`,
    )}&perPage=50`,
    { headers: { Authorization: admin } },
  )
  const afterBody = await after.json()
  assert.ok(
    afterBody.items.every((row) => Number(row.count) === 0),
    JSON.stringify(afterBody.items),
  )
})
