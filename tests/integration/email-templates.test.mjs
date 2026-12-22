// B-09: szablon e-mail po polsku, kod w treści, brak linków, brak kodu w logach.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8094,
  env: { SMTP_HOST: '', SMTP_PORT: '', APP_ENV: 'test' },
})
after(() => cleanup())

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

async function templateBody() {
  // Szablon i SMTP konfiguruje lazy-init przy pierwszym request-otp (B-09).
  await fetch(`${base}/api/collections/users/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `warm-${uid()}@example.com` }),
  })
  const t = await adminToken()
  const r = await fetch(`${base}/api/collections/users`, { headers: { Authorization: t } })
  assert.equal(r.status, 200)
  return String((await r.json()).otp.emailTemplate.body || '')
}

const uid = () => `${Date.now().toString(36)}${process.pid.toString(36)}`

test('szablon — zawiera {OTP} i {OTP_ID}, brak linków (B-09)', async () => {
  const tpl = await templateBody()
  assert.ok(tpl.includes('{OTP}'), 'szablon ma {OTP}')
  assert.ok(tpl.includes('{OTP_ID}'), 'szablon ma {OTP_ID}')
  assert.ok(!tpl.includes('http://') && !tpl.includes('https://'), 'szablon bez linków')
})

test('szablon — po polsku, z frazą o zignorowaniu (B-09)', async () => {
  const tpl = await templateBody()
  assert.ok(tpl.includes('zignoruj'), 'szablon ma frazę „zignoruj”')
  assert.ok(!tpl.includes('Your OTP'), 'brak angielskiego szablonu domyślnego')
  assert.ok(!tpl.includes('verification code'), 'brak angielskiego szablonu domyślnego')
})

test('szablon NEGATYWNY — brak SMTP: wiersz ma failed, attempts i error bez adresu (B-09)', async () => {
  const email = `tpl-${uid()}@example.com`
  const r = await fetch(`${base}/api/collections/users/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  assert.equal(r.status, 200)
  const t = await adminToken()
  const url = `${base}/api/collections/email_messages/records?filter=${encodeURIComponent(`to='${email}'`)}`
  const readRows = async () => (await fetch(url, { headers: { Authorization: t } })).json()
  // Wysyłka OTP kończy się po odpowiedzi HTTP: czekamy, aż wiersz wyjdzie z kolejki.
  const deadline = Date.now() + 30000
  let rows = await readRows()
  while (rows.items[0]?.status === 'queued' && Date.now() < deadline) {
    await new Promise((res) => setTimeout(res, 200))
    rows = await readRows()
  }
  assert.ok(rows.totalItems >= 1, 'wiersz licznika powstał')
  assert.equal(rows.items[0].status, 'failed')
  assert.ok(rows.items[0].attempts > 0, 'attempts zwiększone')
  assert.ok(!(rows.items[0].error || '').includes(email.split('@')[0]), 'error bez adresu')
  assert.ok(!(rows.items[0].error || '').match(/\d{6}/), 'error bez kodu')
})

test('szablon NEGATYWNY — serwer bez SMTP startuje i odpowiada (B-09)', async () => {
  const r = await fetch(`${base}/api/health`)
  assert.equal(r.status, 200)
})
