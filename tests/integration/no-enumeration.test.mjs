import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { superToken } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8096,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1032',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    OTP_MAX_PER_HOUR: '1000',
    PB_RATE_OTP_PER_HOUR: '1000',
    PB_RATE_AUTH_OTP_PER_HOUR: '1000',
  },
})
after(() => cleanup())
const sink = await startSink(1032)
after(() => sink.stop())

const uid = () =>
  `${Date.now().toString(36)}${process.pid.toString(36)}${Math.random().toString(36).slice(2, 6)}`

async function requestOtp(email) {
  const started = performance.now()
  const response = await fetch(`${base}/api/collections/users/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  const durationMs = performance.now() - started
  const body = await response.json().catch(() => null)
  return {
    status: response.status,
    body,
    bodyKeys: body && typeof body === 'object' ? Object.keys(body).sort() : [],
    hasCode: Boolean(body && ('code' in body || 'password' in body)),
    hasOtpId: Boolean(body && 'otpId' in body),
    contentType: response.headers.get('content-type') ?? '',
    durationMs,
  }
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle]
}

const compareResponses = (existing, missing, toleranceMs = 50) => {
  const reasons = []
  const first = existing[0]
  const second = missing[0]
  if (!first || !second) return { ok: false, reasons: ['brak próbek'] }
  if (first.status !== second.status) reasons.push(`status ${first.status} != ${second.status}`)
  if (first.bodyKeys.join(',') !== second.bodyKeys.join(',')) reasons.push('różne klucze odpowiedzi')
  if (first.hasCode || second.hasCode) reasons.push('odpowiedź zawiera kod')
  if (first.hasOtpId !== second.hasOtpId) reasons.push('otpId tylko po jednej stronie')
  if (first.contentType !== second.contentType) reasons.push('różny Content-Type')
  const warmExisting = existing.slice(3).map((sample) => sample.durationMs)
  const warmMissing = missing.slice(3).map((sample) => sample.durationMs)
  const diff = Math.abs(median(warmExisting) - median(warmMissing))
  if (diff > toleranceMs) reasons.push(`mediana różni się o ${diff.toFixed(1)} ms`)
  return { ok: reasons.length === 0, reasons }
}

test('R-09: identyczna odpowiedź request-otp dla istniejącego i nieistniejącego konta', async () => {
  const admin = await superToken(base)
  const tag = uid()
  const existingEmail = `enum-exists-${tag}@example.com`
  const missingEmail = `enum-missing-${tag}@example.com`
  assert.equal((await requestOtp(existingEmail)).status, 200)

  const existing = []
  const missing = []
  for (let i = 0; i < 20; i += 1) {
    existing.push(await requestOtp(existingEmail))
    missing.push(await requestOtp(missingEmail))
  }
  const result = compareResponses(existing, missing)
  assert.equal(result.ok, true, result.reasons.join('; '))

  for (const sample of [...existing, ...missing]) {
    assert.equal(sample.hasCode, false)
    assert.equal(sample.hasOtpId, true)
    assert.equal(sample.status, 200)
  }

  // Konto nieistniejące zostało utworzone przez pierwszy request (B-07),
  // ale kształt odpowiedzi pozostaje identyczny.
  const users = await fetch(
    `${base}/api/collections/users/records?filter=${encodeURIComponent(`email='${missingEmail}'`)}`,
    { headers: { Authorization: admin } },
  )
  assert.equal((await users.json()).totalItems, 1)
})

test('R-09: wielkość liter i konto usunięte nie zmieniają odpowiedzi', async () => {
  const admin = await superToken(base)
  const email = `enum-case-${uid()}@example.com`
  const first = await requestOtp(email)
  const upper = await requestOtp(`Enum-Case-${uid()}@Example.COM`)
  assert.equal(first.status, upper.status)
  assert.deepEqual(first.bodyKeys, upper.bodyKeys)

  const created = await requestOtp(`enum-deleted-${uid()}@example.com`)
  assert.equal(created.status, 200)
  const list = await fetch(
    `${base}/api/collections/users/records?filter=${encodeURIComponent(`id != ''`)}&perPage=200`,
    { headers: { Authorization: admin } },
  )
  const body = await list.json()
  const target = body.items.find((row) => row.email.startsWith('enum-deleted-'))
  assert.ok(target)
  const removed = await fetch(`${base}/api/collections/users/records/${target.id}`, {
    method: 'DELETE',
    headers: { Authorization: admin },
  })
  assert.equal(removed.status, 204)
  const afterDelete = await requestOtp(target.email)
  assert.equal(afterDelete.status, 200)
  assert.deepEqual(afterDelete.bodyKeys, first.bodyKeys)
})

test('R-09: błąd auth-with-otp nie ujawnia istnienia użytkownika', async () => {
  const existingEmail = `enum-auth-${uid()}@example.com`
  const request = await requestOtp(existingEmail)
  assert.equal(request.status, 200)
  const wrongCode = await fetch(`${base}/api/collections/users/auth-with-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ otpId: request.body.otpId, password: '000000' }),
  })
  const missingOtp = await fetch(`${base}/api/collections/users/auth-with-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ otpId: 'nonexistent0000', password: '000000' }),
  })
  const wrongBody = await wrongCode.json().catch(() => ({}))
  const missingBody = await missingOtp.json().catch(() => ({}))
  assert.equal(
    wrongCode.status,
    missingOtp.status,
    `${JSON.stringify(wrongBody)} vs ${JSON.stringify(missingBody)}`,
  )
  assert.equal(String(wrongBody.message ?? ''), String(missingBody.message ?? ''))
})
