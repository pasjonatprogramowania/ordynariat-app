import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'

// R-08: domyślny próg 20 żądań/h na IP (migracja 1751000500 + hook settings).
// Uwaga na off-by-one limitera: PB przepuszcza maxRequests+1 (zweryfikowane na 0.40.5).
const { base, cleanup } = await ensureTestServer({
  port: 8100,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1034',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    OTP_MAX_PER_HOUR: '1000',
    PB_RATE_OTP_PER_HOUR: '20',
    PB_RATE_AUTH_OTP_PER_HOUR: '1000',
  },
})
after(() => cleanup())
const sink = await startSink(1034)
after(() => sink.stop())

const uid = () =>
  `${Date.now().toString(36)}${process.pid.toString(36)}${Math.random().toString(36).slice(2, 6)}`

test('R-08: 22. żądanie z jednego IP → 429 (próg 20/h + off-by-one)', async () => {
  const tag = uid()
  const statuses = []
  let lastHeaders = null
  for (let i = 0; i < 22; i += 1) {
    const response = await fetch(`${base}/api/collections/users/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `limit20-${tag}-${i}@example.com` }),
    })
    statuses.push(response.status)
    lastHeaders = response.headers
  }
  assert.equal(
    statuses.slice(0, 21).every((status) => status === 200),
    true,
    statuses.join(','),
  )
  assert.equal(statuses[21], 429)
  // PocketBase 0.40.5 nie dodaje Retry-After do 429 - UI egzekwuje cooldown 60 s.
  void lastHeaders
})
