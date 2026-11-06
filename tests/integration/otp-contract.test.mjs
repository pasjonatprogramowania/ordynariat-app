// T-08: kontrakt OTP bez prawdziwego SMTP.
// Dowodzi trzech własności z ADR-0003: ważność 15 minut (konfiguracja),
// ponowna wysyłka nie unieważnia poprzedniego kodu i kod przeżywa restart.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { superToken, uid } from './_auth.mjs'

// Sink PRZED serwerem: pierwsza wysyłka nie może wyprzedzić nasłuchu SMTP.
const sink = await startSink(1036)
const { base, cleanup, restart } = await ensureTestServer({
  port: 8104,
  env: {
    APP_ENV: 'test',
    OTP_TEST_ENDPOINT_ENABLED: 'true',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1036',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    PB_RATE_LIMITS_DISABLED: '1',
  },
})
after(() => cleanup())
after(() => sink.stop())

async function post(path, body) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (r.status !== 429) return { status: r.status, body: await r.json().catch(() => null) }
    await new Promise((resolve) => setTimeout(resolve, 600))
  }
  throw new Error(`${path}: 429 nie ustąpił`)
}

async function lastOtp(email) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const r = await fetch(`${base}/api/ordynariat/test/last-otp?email=${encodeURIComponent(email)}`)
    if (r.status === 200) return r.json()
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  return null
}

async function requestCode(email) {
  const request = await post('/api/collections/users/request-otp', { email })
  assert.equal(request.status, 200, `request-otp: ${request.status}`)
  const mailbox = await lastOtp(email)
  assert.ok(mailbox?.code, `brak kodu w skrzynce dla ${email}`)
  return { otpId: request.body.otpId, code: mailbox.code }
}

const auth = (otpId, password) => post('/api/collections/users/auth-with-otp', { otpId, password })

// Bez retry: przy teście limitu prób chcemy zobaczyć faktyczną odpowiedź.
const authOnce = async (otpId, password) => {
  const r = await fetch(`${base}/api/collections/users/auth-with-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ otpId, password }),
  })
  return { status: r.status, body: await r.json().catch(() => null) }
}

test('OTP — kod jest ważny 15 minut (konfiguracja serwera)', async () => {
  const token = await superToken(base)
  const r = await fetch(`${base}/api/collections/users`, {
    headers: { Authorization: token },
  })
  assert.equal(r.status, 200)
  const users = await r.json()
  assert.equal(users.otp?.duration, 900, 'oczekiwano 900 s (15 min)')
  assert.equal(users.otp?.length, 6)
})

test('OTP — ponowna wysyłka nie unieważnia poprzedniego kodu', async () => {
  const email = `otp-resend-${uid()}@example.com`
  const first = await requestCode(email)
  await new Promise((resolve) => setTimeout(resolve, 1000))
  const second = await requestCode(email)
  assert.notEqual(first.code, second.code, 'drugi kod musi być inny')

  const oldCode = await auth(first.otpId, first.code)
  assert.equal(oldCode.status, 200, 'stary kod przestał działać po ponownej wysyłce')
  const newCode = await auth(second.otpId, second.code)
  assert.equal(newCode.status, 200, 'nowy kod nie działa')
})

test('OTP — kod przeżywa restart procesu (trwały zapis)', async () => {
  const email = `otp-restart-${uid()}@example.com`
  const { otpId, code } = await requestCode(email)
  await restart()
  const result = await auth(otpId, code)
  assert.equal(result.status, 200, 'kod nie przetrwał restartu PocketBase')
})

test('OTP NEGATYWNY — kod z innego adresu nie loguje', async () => {
  const a = await requestCode(`otp-a-${uid()}@example.com`)
  const b = await requestCode(`otp-b-${uid()}@example.com`)
  const result = await auth(b.otpId, a.code)
  if (a.code === b.code) return
  assert.equal(result.status, 400, 'kod innego adresu został przyjęty')
})

test('OTP NEGATYWNY — pięć błędnych prób unieważnia kod', async () => {
  const { otpId, code } = await requestCode(`otp-attempts-${uid()}@example.com`)
  const wrong = code === '000000' ? '111111' : '000000'
  for (let attempt = 0; attempt < 5; attempt++) {
    const rejected = await authOnce(otpId, wrong)
    assert.ok([400, 429].includes(rejected.status), `zły kod: ${rejected.status}`)
  }
  const result = await authOnce(otpId, code)
  assert.ok(
    [400, 429].includes(result.status),
    `kod działa po pięciu błędnych próbach (status ${result.status})`,
  )
})
