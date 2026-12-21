// #655: skrzynka kodów OTP endpointu testowego musi być wspólna dla całego procesu.
// JSVM PocketBase obsługuje hooki i trasy pulą osobnych runtime'ów goja, więc stan
// w `globalThis` jednego runtime'u nie jest widoczny w innym. Równoległe żądania
// rozkładają się na wiele runtime'ów: każdy kod musi dać się odczytać przez last-otp.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { uid } from './_auth.mjs'

const sink = await startSink(1054)
const server = await ensureTestServer({
  port: 8140,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1054',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    PB_RATE_LIMITS_DISABLED: '1',
  },
})

after(async () => {
  await server.cleanup()
  sink.stop()
})

const requestOtp = async (email) => {
  const r = await fetch(`${server.base}/api/collections/users/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  assert.equal(r.status, 200, `request-otp: ${r.status} ${await r.clone().text()}`)
  return (await r.json()).otpId
}

const lastOtp = async (email) => {
  const r = await fetch(`${server.base}/api/ordynariat/test/last-otp?email=${encodeURIComponent(email)}`)
  return r.status === 200 ? r.json() : null
}

test('równoległe żądania OTP: każdy kod jest widoczny w last-otp niezależnie od runtime JSVM', async () => {
  const emails = Array.from({ length: 24 }, (_, i) => `mailbox-${i}-${uid()}@example.com`)
  const otpIds = await Promise.all(emails.map(requestOtp))

  // Wysyłka jest asynchroniczna; okno jak w loginAs (30 s, #394) — pętla kończy się,
  // gdy wszystko dotarło, więc zielony przebieg nie trwa dłużej.
  const deadline = Date.now() + 30000
  const found = new Map()
  const sentTo = () => new Set(sink.messages.flatMap((m) => emails.filter((email) => m.includes(email))))
  const done = () => found.size === emails.length && sentTo().size === emails.length
  while (!done() && Date.now() < deadline) {
    const batch = await Promise.all(emails.map(async (email) => [email, await lastOtp(email)]))
    for (const [email, entry] of batch) if (entry) found.set(email, entry)
    if (!done()) await new Promise((res) => setTimeout(res, 250))
  }

  // Każdy mail wyszedł do atrapy SMTP — brak kodu to wina skrzynki, nie wysyłki.
  assert.equal(sentTo().size, emails.length, 'atrapa SMTP nie odebrała wszystkich maili')
  const missing = emails.filter((email) => !found.has(email))
  assert.deepEqual(missing, [], `brak kodu dla ${missing.length}/${emails.length} adresów`)
  emails.forEach((email, i) => {
    assert.equal(found.get(email).otpId, otpIds[i])
    assert.match(found.get(email).code, /^\d{6}$/)
  })
})
