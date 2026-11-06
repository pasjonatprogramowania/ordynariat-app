// S-01: testowe endpointy OTP nie mogą zależeć wyłącznie od APP_ENV.
// Każdy z nich wymaga jednocześnie środowiska z allowlisty i jawnej flagi
// OTP_TEST_ENDPOINT_ENABLED=true. Testy negatywne: produkcja i dev bez flagi.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { uid } from './_auth.mjs'

const sink = await startSink(1041)
const mailEnv = {
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1041',
  SMTP_TLS: 'false',
  OTP_COOLDOWN_SECONDS: '0',
  PB_RATE_LIMITS_DISABLED: '1',
}

const dev = await ensureTestServer({
  port: 8116,
  env: {
    APP_ENV: 'development',
    OTP_TEST_ENDPOINT_ENABLED: 'true',
    DEMO_LOGIN_ENABLED: 'true',
    ...mailEnv,
  },
})
const devNoFlag = await ensureTestServer({
  port: 8117,
  env: { APP_ENV: 'development', OTP_TEST_ENDPOINT_ENABLED: 'false', DEMO_LOGIN_ENABLED: 'true' },
})
const production = await ensureTestServer({
  port: 8118,
  env: { APP_ENV: 'production', OTP_TEST_ENDPOINT_ENABLED: 'true', DEMO_LOGIN_ENABLED: 'true' },
})

after(async () => {
  await Promise.all([dev.cleanup(), devNoFlag.cleanup(), production.cleanup()])
  sink.stop()
})

const demoLogin = (base) =>
  fetch(`${base}/api/ordynariat/demo-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'demo@user.pl', code: '12345' }),
  })

async function assertTestEndpointsAbsent(base) {
  const lastOtp = await fetch(
    `${base}/api/ordynariat/test/last-otp?email=${encodeURIComponent('nikt@example.com')}`,
  )
  assert.equal(lastOtp.status, 404, 'last-otp musi zwracać 404')

  const deletion = await fetch(`${base}/api/ordynariat/test/last-deletion-code?token=cokolwiek`)
  assert.equal(deletion.status, 404, 'last-deletion-code musi zwracać 404')

  const demo = await demoLogin(base)
  assert.equal(demo.status, 404, 'demo-login musi zwracać 404')
}

test('production: last-otp, last-deletion-code i demo-login → 404', async () => {
  await assertTestEndpointsAbsent(production.base)
})

test('development bez OTP_TEST_ENDPOINT_ENABLED: wszystkie endpointy → 404', async () => {
  await assertTestEndpointsAbsent(devNoFlag.base)
})

test('development z flagą: last-otp zwraca kod z wysłanej wiadomości', async () => {
  const email = `s01-dev-${uid()}@example.com`
  const request = await fetch(`${dev.base}/api/collections/users/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  assert.equal(request.status, 200)

  let response = null
  for (let attempt = 0; attempt < 20; attempt++) {
    response = await fetch(`${dev.base}/api/ordynariat/test/last-otp?email=${encodeURIComponent(email)}`)
    if (response.status === 200) break
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  assert.equal(response?.status, 200, 'last-otp nie zwrócił kodu w dev z flagą')
  const body = await response.json()
  assert.match(body.code, /^\d{6}$/)
})

test('development z flagą: demo-login działa', async () => {
  const response = await demoLogin(dev.base)
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(typeof body.token, 'string')
  assert.equal(body.record.email, 'demo@user.pl')
})
