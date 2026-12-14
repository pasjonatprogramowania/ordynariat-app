// S-07 (#496): serwerowe unieważnienie wszystkich aktywnych sesji użytkownika (rotacja tokenKey).
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, makePilgrimageApi, superToken, uid } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8121,
  env: {
    APP_ENV: 'test',
    OTP_TEST_ENDPOINT_ENABLED: 'true',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1043',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    PB_RATE_LIMITS_DISABLED: '1',
  },
})
after(() => cleanup())
const sink = await startSink(1043)
after(() => sink.stop())

async function api(method, path, token, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null }
}

test('S-07: niezalogowane żądanie logout-all zwraca 401', async () => {
  const res = await api('POST', '/api/ordynariat/auth/logout-all', '')
  assert.equal(res.status, 401)
})

test('S-07: POST /api/ordynariat/auth/logout-all unieważnia wszystkie dotychczasowe tokeny konta', async () => {
  const su = await superToken(base)
  await makePilgrimageApi(base, su)
  const email = `revoke-${uid()}@example.com`

  const session1 = await loginAs(base, email)
  const session2 = await loginAs(base, email)

  // Oba tokeny działają przed unieważnieniem.
  const before = await api('POST', '/api/collections/users/auth-refresh', session1.token)
  assert.equal(before.status, 200)

  // Unieważnienie z sesji 2.
  const revoked = await api('POST', '/api/ordynariat/auth/logout-all', session2.token)
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body))
  assert.equal(revoked.body?.ok, true)

  // Zarówno token 1, token z auth-refresh, jak i token 2 są teraz odrzucane jako 401.
  const after1 = await api('POST', '/api/collections/users/auth-refresh', session1.token)
  assert.equal(after1.status, 401, 'stary token sesji 1 musi przestać działać')

  const afterRefreshed = await api('POST', '/api/collections/users/auth-refresh', before.body.token)
  assert.equal(afterRefreshed.status, 401, 'token z auth-refresh przed logout-all też musi wygasnąć')

  const after2 = await api('POST', '/api/collections/users/auth-refresh', session2.token)
  assert.equal(after2.status, 401, 'token sesji 2 po rotacji tokenKey również wygasa')

  // Ponowne logowanie kodem OTP wydaje nowy, działający token.
  const session3 = await loginAs(base, email)
  const freshCheck = await api('POST', '/api/collections/users/auth-refresh', session3.token)
  assert.equal(freshCheck.status, 200)
})
