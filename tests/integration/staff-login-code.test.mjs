// ADR-0097: personel generuje kod logowania dla osoby.
// Zakres: admin dowolne konto, opiekun własna grupa i pielgrzymka, pielgrzym 403,
// brak sesji 401. Kod działa w standardowym `auth-with-otp`, a wpis audytu
// (`access_logs`) nie zawiera kodu. Bez limitów publicznego `request-otp`.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8132,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1047',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
  },
})
after(() => cleanup())
const sink = await startSink(1047)
after(() => sink.stop())

const json = (token, extra = {}) => ({
  ...(token ? { Authorization: token } : {}),
  'Content-Type': 'application/json',
  ...extra,
})

async function api(method, path, token, body) {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: json(token),
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let data = null
  try {
    data = await r.json()
  } catch {
    // brak ciała
  }
  return { status: r.status, body: data }
}

const loginCode = (token, userId) => api('POST', '/api/ordynariat/staff/login-code', token, { userId })

let su
let state
async function setup() {
  if (state) return state
  su = await superToken(base)
  const pgA = await makePilgrimageApi(base, su)
  const pgB = await makePilgrimageApi(base, su, { name: 'Inna pielgrzymka' })
  const mkGroup = async (pilgrimage, name) =>
    (await api('POST', '/api/collections/groups/records', su, { pilgrimage, name })).body
  const groupA1 = await mkGroup(pgA.id, 'Grupa A1')
  const groupA2 = await mkGroup(pgA.id, 'Grupa A2')
  const groupB = await mkGroup(pgB.id, 'Grupa B')

  const mkUser = async (prefix, role, pilgrimage, extra = {}) => {
    const email = `${prefix}-${uid()}@example.com`
    const created = await api('POST', '/api/collections/users/records', su, {
      email,
      role,
      assigned_pilgrimage: pilgrimage,
      password: 'Testowe-haslo-12345',
      passwordConfirm: 'Testowe-haslo-12345',
      ...extra,
    })
    assert.equal(created.status, 200, `konto ${prefix}: ${JSON.stringify(created.body)}`)
    return created.body
  }
  const mkParticipant = async (pilgrimage, group, userId, n) =>
    (
      await api('POST', '/api/collections/participants/records', su, {
        pilgrimage,
        group,
        user: userId,
        first_name: `Jan${n}`,
        last_name: 'Testowy',
        email: `p-${n}-${uid()}@example.com`,
        phone: '600100200',
        status: 'confirmed',
        consent_processing: true,
      })
    ).body

  const userA1 = await mkUser('staff-a1', 'user', pgA.id)
  const userA2 = await mkUser('staff-a2', 'user', pgA.id)
  const userB = await mkUser('staff-b', 'user', pgB.id)
  await mkParticipant(pgA.id, groupA1.id, userA1.id, 'a1')
  await mkParticipant(pgA.id, groupA2.id, userA2.id, 'a2')
  await mkParticipant(pgB.id, groupB.id, userB.id, 'b1')

  const guardianAccount = await mkUser('staff-op', 'opiekun', pgA.id, { guardian_group: groupA1.id })
  const adminAccount = await mkUser('staff-adm', 'admin', pgA.id)

  const guardian = await loginAs(base, guardianAccount.email)
  const admin = await loginAs(base, adminAccount.email)
  const pilgrim = await loginAs(base, userA1.email)
  state = {
    pgA,
    pgB,
    groupA1,
    userA1,
    userA2,
    userB,
    guardianAccount,
    adminAccount,
    guardian,
    admin,
    pilgrim,
  }
  return state
}

test('ADR-0097: brak sesji → 401', async () => {
  await setup()
  const r = await loginCode('', 'any')
  assert.equal(r.status, 401)
})

test('ADR-0097: pielgrzym nie może wygenerować kodu → 403', async () => {
  const s = await setup()
  const r = await loginCode(s.pilgrim.token, s.userA1.id)
  assert.equal(r.status, 403)
})

test('ADR-0097: opiekun poza własną grupą → 403', async () => {
  const s = await setup()
  const otherGroup = await loginCode(s.guardian.token, s.userA2.id)
  assert.equal(otherGroup.status, 403)
  const otherPilgrimage = await loginCode(s.guardian.token, s.userB.id)
  assert.equal(otherPilgrimage.status, 403)
})

test('ADR-0097: opiekun w swojej grupie → 200 (kod 6 cyfr i ważność)', async () => {
  const s = await setup()
  const r = await loginCode(s.guardian.token, s.userA1.id)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok(r.body.otpId, 'brak otpId')
  assert.match(r.body.code, /^\d{6}$/)
  const ttl = new Date(r.body.expiresAt).getTime() - Date.now()
  assert.ok(ttl > 850_000 && ttl <= 910_000, `ważność ${ttl} ms poza zakresem 15 min`)
})

test('ADR-0097: admin może wygenerować kod dla dowolnego konta → 200', async () => {
  const s = await setup()
  const r = await loginCode(s.admin.token, s.userB.id)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.match(r.body.code, /^\d{6}$/)
})

test('ADR-0097: pięć wywołań z rzędu przechodzi (bez cooldownu i limitu)', async () => {
  const s = await setup()
  const codes = new Set()
  for (let i = 0; i < 5; i++) {
    const r = await loginCode(s.admin.token, s.userA1.id)
    assert.equal(r.status, 200, `próba ${i + 1}: ${JSON.stringify(r.body)}`)
    codes.add(r.body.otpId)
  }
  assert.equal(codes.size, 5, 'każde wywołanie ma tworzyć nowy OTP')
})

test('ADR-0097: wygenerowany kod loguje przez standardowe auth-with-otp', async () => {
  const s = await setup()
  const r = await loginCode(s.guardian.token, s.userA1.id)
  assert.equal(r.status, 200)
  const auth = await api('POST', '/api/collections/users/auth-with-otp', '', {
    otpId: r.body.otpId,
    password: r.body.code,
  })
  assert.equal(auth.status, 200, JSON.stringify(auth.body))
  assert.equal(auth.body.record.id, s.userA1.id)
  assert.ok(auth.body.token)
})

test('ADR-0097: wpis audytu ma aktora i konto docelowe, nigdy kod', async () => {
  const s = await setup()
  const r = await loginCode(s.guardian.token, s.userA1.id)
  assert.equal(r.status, 200)
  const logs = await api(
    'GET',
    '/api/collections/access_logs/records?perPage=50&sort=-created&filter=' +
      encodeURIComponent('action = "staff_login_code"'),
    su,
  )
  assert.equal(logs.status, 200)
  const entry = logs.body.items.find((item) => String(item.details || '').includes(s.userA1.id))
  assert.ok(entry, 'brak wpisu audytu dla wygenerowanego kodu')
  assert.equal(entry.user, s.guardianAccount.id, 'aktor wpisu')
  assert.equal(entry.record_count, 1)
  for (const item of logs.body.items) {
    assert.ok(!String(item.details || '').includes(r.body.code), 'kod wyciekł do audytu')
  }
})
