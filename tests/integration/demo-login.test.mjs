// Test kont demo: endpoint musi działać w środowisku testowym, mimo że
// logowanie odbywa się bez wysyłki e-maila i bez rekordu OTP.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8112,
  env: {
    APP_ENV: 'test',
    OTP_TEST_ENDPOINT_ENABLED: 'true',
    DEMO_LOGIN_ENABLED: 'true',
    PB_RATE_LIMITS_DISABLED: '1',
  },
})
after(() => cleanup())

const postDemo = (body) =>
  fetch(`${base}/api/ordynariat/demo-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

test('demo-login: poprawny kod zwraca token i konto demo', async () => {
  const response = await postDemo({ email: 'demo@user.pl', code: '12345' })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.record.email, 'demo@user.pl')
  assert.equal(body.record.demo_all_pilgrimages, true)
  assert.equal(typeof body.token, 'string')
  assert.ok(body.token.length > 20)
})

test('demo-login: konto opiekuna ma role opiekun i nie jest superadminem', async () => {
  const response = await postDemo({ email: 'demo@opiekun.pl', code: '12345' })
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.record.email, 'demo@opiekun.pl')
  assert.equal(body.record.role, 'opiekun')
  assert.equal(body.record.is_superadmin, false)
})

test('demo-login: błędny kod nie zwraca tokenu', async () => {
  const response = await postDemo({ email: 'demo@user.pl', code: '00000' })
  assert.equal(response.status, 400)
  const body = await response.json()
  assert.equal(body.token, undefined)
})
