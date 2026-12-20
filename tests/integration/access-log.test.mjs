// B-11: rejestr dostępu do danych osobowych (RODO art. 30).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, makePilgrimageApi, uid } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8096,
  env: {
    APP_ENV: 'test',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1029',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
  },
})
after(() => cleanup())
const sink = await startSink(1029)
after(() => sink.stop())

async function countLogs() {
  const t = await superToken(base)
  const r = await fetch(`${base}/api/collections/access_logs/records?perPage=500`, {
    headers: { Authorization: t },
  })
  assert.equal(r.status, 200)
  return (await r.json()).items
}

async function listParticipants(token, filter) {
  const q = filter ? `?filter=${encodeURIComponent(filter)}` : ''
  return fetch(`${base}/api/collections/participants/records${q}`, {
    headers: { Authorization: token },
  })
}

let su
let pg
let admin
let user
let participantId
async function setup() {
  if (pg) return
  su = await superToken(base)
  pg = await makePilgrimageApi(base, su)
  // konto admina: rejestracja przez OTP, promocja przez superusera, świeży login
  const admEmail = `log-adm-${uid()}@example.com`
  const first = await loginAs(base, admEmail)
  const promo = await fetch(`${base}/api/collections/users/records/${first.user.id}`, {
    method: 'PATCH',
    headers: { Authorization: su, 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'admin', assigned_pilgrimage: pg.id }),
  })
  assert.equal(promo.status, 200)
  // świeży login po promocji (token z rolą admin)
  const relog = await fetch(`${base}/api/collections/users/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: admEmail }),
  })
  const { otpId } = await relog.json()
  const deadline = Date.now() + 10000
  let mb = null
  while (Date.now() < deadline) {
    const lr = await fetch(`${base}/api/ordynariat/test/last-otp?email=${encodeURIComponent(admEmail)}`)
    if (lr.status === 200) {
      mb = await lr.json()
      break
    }
    await new Promise((res) => setTimeout(res, 500))
  }
  const a = await fetch(`${base}/api/collections/users/auth-with-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ otpId, password: mb.code }),
  })
  const auth = await a.json()
  admin = { user: auth.record, token: auth.token }
  assert.equal(admin.user.role, 'admin')
  // zwykły użytkownik z własnym zapisem
  user = await loginAs(base, `log-usr-${uid()}@example.com`)
  const p = await fetch(`${base}/api/collections/participants/records`, {
    method: 'POST',
    headers: { Authorization: user.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      user: user.user.id,
      pilgrimage: pg.id,
      first_name: 'Jan',
      last_name: 'Kowalski',
      email: `jan-${uid()}@example.com`,
      phone: '600100200',
      military_unit: '1 Brygada Pancerna',
      rank: 'kapral',
      position: 'dowódca drużyny',
      consent_processing: true,
      consent_image: true,
    }),
  })
  assert.equal(p.status, 200)
  participantId = (await p.json()).id
}

test('log — lista uczestników przez admina zapisuje wpis (B-11)', async () => {
  await setup()
  const before = (await countLogs()).length
  const r = await listParticipants(admin.token, `pilgrimage='${pg.id}'`)
  assert.equal(r.status, 200)
  const shown = (await r.json()).items.length
  const after = await countLogs()
  assert.equal(after.length, before + 1, 'dokładnie jeden nowy wpis')
  const entry = after[after.length - 1]
  assert.equal(entry.action, 'list_participants')
  assert.equal(entry.user, admin.user.id)
  assert.equal(entry.pilgrimage, pg.id)
  assert.equal(entry.record_count, shown)
})

test('log — podgląd cudzego rekordu zapisuje view_participant (B-11)', async () => {
  await setup()
  const before = (await countLogs()).length
  const r = await fetch(`${base}/api/collections/participants/records/${participantId}`, {
    headers: { Authorization: admin.token },
  })
  assert.equal(r.status, 200)
  const after = await countLogs()
  assert.equal(after.length, before + 1)
  const entry = after[after.length - 1]
  assert.equal(entry.action, 'view_participant')
  assert.equal(entry.user, admin.user.id)
  assert.equal(entry.record_count, 1)
})

test('log — eksport przez endpoint zapisuje export_participants (B-11)', async () => {
  await setup()
  const before = (await countLogs()).length
  const rejected = await fetch(`${base}/api/ordynariat/log-export?pilgrimage=${pg.id}&count=7`, {
    headers: { Authorization: admin.token },
  })
  assert.notEqual(rejected.status, 200, 'GET nie jest już obsługiwany')
  assert.equal((await countLogs()).length, before, 'odrzucony GET nie zapisuje wpisu')

  const participants = await listParticipants(su, `pilgrimage='${pg.id}'`)
  assert.equal(participants.status, 200)
  const expectedCount = (await participants.json()).items.length

  const r = await fetch(`${base}/api/ordynariat/log-export`, {
    method: 'POST',
    headers: { Authorization: admin.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pilgrimage: pg.id, count: 9999, details: 'Jan Kowalski' }),
  })
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('cache-control'), 'no-store')
  const after = await countLogs()
  assert.equal(after.length, before + 1)
  const entry = after[after.length - 1]
  assert.equal(entry.action, 'export_participants')
  assert.equal(entry.pilgrimage, pg.id)
  assert.equal(entry.details, 'eksport listy uczestników')
  assert.ok(!entry.details.includes('Jan Kowalski'))
  assert.equal(entry.record_count, expectedCount)
})

test('log NEGATYWNY — własny rekord usera nie jest logowany (B-11)', async () => {
  await setup()
  const before = (await countLogs()).length
  const r = await fetch(`${base}/api/collections/participants/records/${participantId}`, {
    headers: { Authorization: user.token },
  })
  assert.equal(r.status, 200)
  assert.equal((await countLogs()).length, before)
})

test('log NEGATYWNY — zapis/modyfikacja/usunięcie logu z klienta odrzucone (B-11)', async () => {
  await setup()
  const t = await superToken(base)
  const before = (await countLogs()).length
  const post = await fetch(`${base}/api/collections/access_logs/records`, {
    method: 'POST',
    headers: { Authorization: admin.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ user: admin.user.id, action: 'list_participants', record_count: 1 }),
  })
  assert.ok(post.status >= 400, `POST odrzucony (jest ${post.status})`)
  const rows = await countLogs()
  assert.equal(rows.length, before)
  const victim = rows[rows.length - 1]
  // Odrzucenie dotyczy też admina (rola), nie tylko zwykłego usera.
  // (Superuser omija reguły z natury — to konto devops z dostępem do bazy.)
  const patch = await fetch(`${base}/api/collections/access_logs/records/${victim.id}`, {
    method: 'PATCH',
    headers: { Authorization: admin.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ record_count: 999 }),
  })
  assert.ok(patch.status >= 400, `PATCH odrzucony (jest ${patch.status})`)
  const del = await fetch(`${base}/api/collections/access_logs/records/${victim.id}`, {
    method: 'DELETE',
    headers: { Authorization: admin.token },
  })
  assert.ok(del.status >= 400, `DELETE odrzucony (jest ${del.status})`)
  const check = await (
    await fetch(`${base}/api/collections/access_logs/records/${victim.id}`, {
      headers: { Authorization: t },
    })
  ).json()
  assert.notEqual(check.record_count, 999)
})

test('log NEGATYWNY — wpisy nie zawierają danych osobowych (B-11)', async () => {
  await setup()
  const rows = await countLogs()
  assert.ok(rows.length > 0, 'są wpisy do sprawdzenia')
  const dump = JSON.stringify(rows)
  assert.ok(!/@example\.com/.test(dump), 'brak e-maili')
  assert.ok(!/600100200/.test(dump), 'brak telefonów (testowych)')
  assert.ok(!/\d{1,3}(\.\d{1,3}){3}/.test(dump.replace(/"updated":"[^"]*"/g, '')), 'brak adresów IP')
})
