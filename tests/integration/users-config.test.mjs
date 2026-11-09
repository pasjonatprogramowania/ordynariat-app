// B-02: kolekcja users + konfiguracja OTP (odczyt przez API, przepływ request-otp).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BASE, serverUp, adminToken, getCollection, uid } from './_helpers.mjs'

const UP = await serverUp()

test('users — kolekcja istnieje i ma pola z modelu (B-02)', { skip: !UP && 'brak serwera PB' }, async () => {
  const token = await adminToken()
  const { status, body } = await getCollection('users', token)
  assert.equal(status, 200)
  assert.equal(body.type, 'auth')
  const names = (body.fields || []).map((f) => f.name)
  for (const f of [
    'email',
    'name',
    'phone',
    'role',
    'consent_marketing',
    'last_login_at',
    'active_pilgrimage',
  ]) {
    assert.ok(names.includes(f), `brak pola users.${f}`)
  }
  const role = body.fields.find((f) => f.name === 'role')
  assert.equal(role.type, 'select')
  assert.deepEqual([...role.values].sort(), ['admin', 'opiekun', 'user'])
})

test(
  'users — konfiguracja auth: zero haseł, OTP 6 cyfr / 900 s, token 30 dni (B-02)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const { body } = await getCollection('users', token)
    const otp = body.otp ?? body.options?.otp
    const pwd = body.passwordAuth ?? body.options?.passwordAuth
    const sess = body.authToken ?? body.options?.authToken
    assert.ok(otp, 'brak konfiguracji otp w odpowiedzi API')
    assert.equal(otp.enabled, true)
    assert.equal(otp.duration, 900)
    assert.equal(otp.length, 6)
    assert.ok(pwd, 'brak konfiguracji passwordAuth w odpowiedzi API')
    assert.equal(pwd.enabled, false)
    assert.ok(sess, 'brak konfiguracji authToken w odpowiedzi API')
    assert.equal(sess.duration, 2592000)
  },
)

test(
  'users — request-otp zwraca otpId i nie zwraca kodu (B-02 pozytywny + negatywny)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const email = `otp-${uid()}@example.com`
    // konto przez API (hook rejestracji z B-07 nie jest w zakresie tego zadania)
    const created = await fetch(`${BASE}/api/collections/users/records`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: token },
      body: JSON.stringify({
        email,
        password: 'x'.repeat(12),
        passwordConfirm: 'x'.repeat(12),
        role: 'user',
        consent_marketing: false,
      }),
    })
    assert.equal(created.status, 200)
    const r = await fetch(`${BASE}/api/collections/users/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    })
    assert.equal(r.status, 200)
    const body = await r.json()
    assert.ok(body.otpId, 'brak otpId w odpowiedzi request-otp')
    const raw = JSON.stringify(body)
    assert.ok(!/\b\d{6}\b/.test(raw), `odpowiedź request-otp zawiera 6-cyfrowy kod: ${raw}`)
    assert.ok(!raw.includes('@'), 'odpowiedź request-otp nie może zdradzać adresu/konta')
  },
)

test(
  'users — NEGATYWNY: auth-with-password nie zwraca tokenu (B-02)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const r = await fetch(`${BASE}/api/collections/users/auth-with-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identity: 'a@example.com', password: 'cokolwiek' }),
    })
    let body = {}
    try {
      body = await r.json()
    } catch {
      /* brak ciała */
    }
    assert.ok(
      !body.token,
      `auth-with-password zwrócił token (status ${r.status}) — hasła muszą być wyłączone`,
    )
    assert.notEqual(r.status, 200)
  },
)
