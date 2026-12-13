// B-02: wbudowany limiter PocketBase per IP dla endpointów OTP.
// Serwer z PB_RATE_OTP_PER_HOUR=2 + OTP_COOLDOWN_SECONDS=0 (żeby limity per
// e-mail z B-08 nie maskowały limitu per IP). Każde żądanie z INNEGO adresu —
// 429 dowodzi, że limit jest per IP, nie per e-mail.
// Wzorzec: tests/integration/otp-limits.test.mjs + _server.mjs + _smtp-sink.mjs.
//
// UWAGA (off-by-one limitera): PB przepuszcza maxRequests+1 żądań (licznik
// jest sprawdzany jako `> max`), więc przy progu 2 pierwsze TRZY żądania
// mają 200, a czwarte 429. Zweryfikowane empirycznie na 0.40.5.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8111,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1031',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    PB_RATE_OTP_PER_HOUR: '2',
  },
})
after(() => cleanup())
const sink = await startSink(1031)
after(() => sink.stop())

const ADMIN_EMAIL = process.env.PB_ADMIN_EMAIL || 'admin@example.com'
const ADMIN_PASSWORD = process.env.PB_ADMIN_PASSWORD || 'admin-admin-12345'

async function adminToken() {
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

async function requestOtp(email) {
  const r = await fetch(`${base}/api/collections/users/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  return r.status
}

test('rate-limit-ip — kontrola: /api/settings pokazuje rateLimits.enabled=true (B-02)', async () => {
  const t = await adminToken()
  const r = await fetch(`${base}/api/settings`, { headers: { Authorization: t } })
  assert.equal(r.status, 200)
  const rl = (await r.json()).rateLimits
  assert.equal(rl.enabled, true)
  const otp = (rl.rules || []).filter((x) => x.label === '*:requestOTP')
  const auth = (rl.rules || []).filter((x) => x.label === '*:authWithOTP')
  assert.equal(otp.length, 1, 'dokładnie jedna reguła *:requestOTP (bez duplikatów)')
  assert.equal(auth.length, 1, 'dokładnie jedna reguła *:authWithOTP (bez duplikatów)')
  assert.equal(otp[0].maxRequests, 2)
  // ADR-0056: okno limitera IP to 60 s (nie godzina) — nazwa PB_RATE_*_PER_HOUR historyczna.
  assert.equal(otp[0].duration, 60)
  assert.equal(auth[0].maxRequests, 2)
  assert.equal(auth[0].duration, 60)
})

test('rate-limit-ip NEGATYWNY — czwarte żądanie z tego IP to 429 mimo różnych adresów (B-02)', async () => {
  const tag = uid()
  const statuses = []
  for (let i = 0; i < 4; i++) {
    statuses.push(await requestOtp(`iplim-${tag}-${i}@example.com`))
  }
  assert.deepEqual(
    statuses,
    [200, 200, 200, 429],
    '3 pierwsze przechodzą (off-by-one: maxRequests+1), 4. odrzuca limiter IP',
  )
})

test('rate-limit-ip NEGATYWNY — kolejny świeży adres też dostaje 429 w tym samym oknie (B-02)', async () => {
  assert.equal(await requestOtp(`iplim-next-${uid()}@example.com`), 429)
})
