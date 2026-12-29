// ADR-0097: personel generuje kod logowania dla osoby.
// Zakres: admin tylko zwykłe konta własnej pielgrzymki, opiekun tylko konto
// `user` z własnej grupy, konta personelu wyłącznie dla superadmina. Pielgrzym
// dostaje 403, brak sesji 401. Kod działa w standardowym `auth-with-otp`.
// Audyt (`access_logs`) powstaje przed OTP i nigdy nie zawiera kodu.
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
  const otherAdminAccount = await mkUser('staff-adm-target', 'admin', pgA.id)
  const superadminAccount = await mkUser('staff-super', 'admin', pgA.id, { is_superadmin: true })
  await mkParticipant(pgA.id, groupA1.id, userA1.id, 'a1')
  await mkParticipant(pgA.id, groupA2.id, userA2.id, 'a2')
  await mkParticipant(pgB.id, groupB.id, userB.id, 'b1')
  await mkParticipant(pgA.id, groupA1.id, otherAdminAccount.id, 'adm')

  const guardianAccount = await mkUser('staff-op', 'opiekun', pgA.id, { guardian_group: groupA1.id })
  const adminAccount = await mkUser('staff-adm', 'admin', pgA.id)

  const guardian = await loginAs(base, guardianAccount.email)
  const admin = await loginAs(base, adminAccount.email)
  const superadmin = await loginAs(base, superadminAccount.email)
  const pilgrim = await loginAs(base, userA1.email)
  state = {
    pgA,
    pgB,
    groupA1,
    userA1,
    userA2,
    userB,
    otherAdminAccount,
    superadminAccount,
    guardianAccount,
    adminAccount,
    guardian,
    admin,
    superadmin,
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
  assert.equal(r.status, 200)
  assert.ok(r.body.otpId, 'brak otpId')
  assert.ok(/^\d{6}$/.test(r.body.code), 'kod nie ma 6 cyfr')
  const ttl = new Date(r.body.expiresAt).getTime() - Date.now()
  assert.ok(ttl > 850_000 && ttl <= 910_000, `ważność ${ttl} ms poza zakresem 15 min`)
})

test('ADR-0097: admin może wygenerować kod dla użytkownika własnej pielgrzymki → 200', async () => {
  const s = await setup()
  const r = await loginCode(s.admin.token, s.userA2.id)
  assert.equal(r.status, 200)
  assert.ok(/^\d{6}$/.test(r.body.code), 'kod nie ma 6 cyfr')
})

test('ADR-0097: admin nie może wygenerować kodu dla użytkownika innej pielgrzymki → 403', async () => {
  const s = await setup()
  const r = await loginCode(s.admin.token, s.userB.id)
  assert.equal(r.status, 403)
})

test('ADR-0097: admin nie może wygenerować kodu dla admina własnej pielgrzymki → 403', async () => {
  const s = await setup()
  const r = await loginCode(s.admin.token, s.otherAdminAccount.id)
  assert.equal(r.status, 403)
})

test('ADR-0097: admin nie może wygenerować kodu dla superadmina → 403', async () => {
  const s = await setup()
  const r = await loginCode(s.admin.token, s.superadminAccount.id)
  assert.equal(r.status, 403)
})

test('ADR-0097: opiekun nie może wygenerować kodu dla admina ze swojej grupy → 403', async () => {
  const s = await setup()
  const r = await loginCode(s.guardian.token, s.otherAdminAccount.id)
  assert.equal(r.status, 403)
})

test('ADR-0097: superadmin może wygenerować kod dla admina → 200', async () => {
  const s = await setup()
  const r = await loginCode(s.superadmin.token, s.otherAdminAccount.id)
  assert.equal(r.status, 200)
  assert.ok(/^\d{6}$/.test(r.body.code), 'kod nie ma 6 cyfr')
})

test('ADR-0097: pięć wywołań z rzędu przechodzi (bez cooldownu i limitu)', async () => {
  const s = await setup()
  const codes = new Set()
  for (let i = 0; i < 5; i++) {
    const r = await loginCode(s.admin.token, s.userA1.id)
    assert.equal(r.status, 200, `próba ${i + 1} nie powiodła się`)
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
  assert.equal(auth.status, 200)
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

test('ADR-0097: superuser PocketBase ma audyt bez relacji do users → 200', async () => {
  const s = await setup()
  const superusers = await api('GET', '/api/collections/_superusers/records?perPage=1', su)
  assert.equal(superusers.status, 200)
  const actorId = superusers.body.items[0].id
  const r = await loginCode(su, s.userA2.id)
  assert.equal(r.status, 200)
  const logs = await api(
    'GET',
    '/api/collections/access_logs/records?perPage=50&sort=-created&filter=' +
      encodeURIComponent('action = "staff_login_code"'),
    su,
  )
  const entry = logs.body.items.find(
    (item) =>
      String(item.details || '').includes(s.userA2.id) && String(item.details || '').includes(actorId),
  )
  assert.ok(entry, 'brak wpisu audytu z identyfikatorem superusera')
  assert.equal(entry.user, '', 'superuser nie może być relacją do users')
  assert.ok(!String(entry.details || '').includes(r.body.code), 'kod wyciekł do audytu superusera')
})

test('ADR-0097: błąd zapisu audytu nie tworzy ani nie zwraca kodu → 500', async () => {
  const s = await setup()
  const otpPath =
    '/api/collections/_otps/records?perPage=1&filter=' + encodeURIComponent(`recordRef = "${s.userA2.id}"`)
  const before = await api('GET', otpPath, su)
  assert.equal(before.status, 200)
  const collection = await api('GET', '/api/collections/access_logs', su)
  assert.equal(collection.status, 200)
  const originalFields = collection.body.fields
  const invalidFields = originalFields.map((field) =>
    field.name === 'action'
      ? { ...field, values: field.values.filter((value) => value !== 'staff_login_code') }
      : field,
  )
  try {
    const invalidated = await api('PATCH', '/api/collections/access_logs', su, { fields: invalidFields })
    assert.equal(invalidated.status, 200, JSON.stringify(invalidated.body))
    const r = await loginCode(s.admin.token, s.userA2.id)
    assert.equal(r.status, 500)
    assert.ok(!Object.hasOwn(r.body, 'code'), 'odpowiedź błędu zawiera kod')
    assert.ok(!Object.hasOwn(r.body, 'otpId'), 'odpowiedź błędu zawiera otpId')
    const after = await api('GET', otpPath, su)
    assert.equal(after.status, 200)
    assert.equal(after.body.totalItems, before.body.totalItems, 'bez audytu nie wolno utworzyć OTP')
  } finally {
    const restored = await api('PATCH', '/api/collections/access_logs', su, { fields: originalFields })
    assert.equal(restored.status, 200, JSON.stringify(restored.body))
  }
})

// #973: organizator pielgrzymki A nie może przejąć konta osoby z pielgrzymki B.
const patch = (collection, id, token, body) =>
  api('PATCH', `/api/collections/${collection}/records/${id}`, token, body)

const participantBody = (s, extra = {}) => ({
  pilgrimage: s.pgA.id,
  group: s.groupA1.id,
  first_name: 'Anna',
  last_name: 'Testowa',
  email: `p973-${uid()}@example.com`,
  phone: '600100200',
  consent_processing: true,
  ...extra,
})

const createParticipant = (token, body) => api('POST', '/api/collections/participants/records', token, body)

async function createAccount(prefix, pilgrimage) {
  const created = await api('POST', '/api/collections/users/records', su, {
    email: `${prefix}-${uid()}@example.com`,
    role: 'user',
    assigned_pilgrimage: pilgrimage,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  return created.body
}

test('#973: cały łańcuch admin A → uczestnik → opiekun → kod osoby z B kończy się 403', async () => {
  const s = await setup()
  const victim = await createAccount('v973-chain', s.pgB.id)
  const linked = await createParticipant(s.admin.token, participantBody(s, { user: victim.id }))
  const guardianEmail = `g973-${uid()}@example.com`
  const guardian = await api('POST', '/api/collections/users/records', s.admin.token, {
    email: guardianEmail,
    role: 'opiekun',
    assigned_pilgrimage: s.pgA.id,
    guardian_group: s.groupA1.id,
  })
  assert.equal(guardian.status, 200, JSON.stringify(guardian.body))
  const session = await loginAs(base, guardianEmail)
  const code = await loginCode(session.token, victim.id)
  assert.equal(code.status, 403, 'opiekun z A dostał kod osoby z B')
  assert.equal(linked.status, 400, 'admin A powiązał konto osoby z B')
})

test('#973: opiekun nie dostaje kodu osoby z B ani bez pielgrzymki, mimo zapisu w jego grupie', async () => {
  const s = await setup()
  for (const [prefix, pilgrimage] of [
    ['v973-other', s.pgB.id],
    ['v973-none', ''],
  ]) {
    const victim = await createAccount(prefix, pilgrimage)
    const row = await createParticipant(su, participantBody(s, { user: victim.id, status: 'confirmed' }))
    assert.equal(row.status, 200, JSON.stringify(row.body))
    assert.equal((await loginCode(s.guardian.token, victim.id)).status, 403, prefix)
  }
})

test('#973: admin A nie podmienia pola user w istniejącym zapisie na konto z B', async () => {
  const s = await setup()
  const victim = await createAccount('v973-patch', s.pgB.id)
  const row = await createParticipant(s.admin.token, participantBody(s))
  assert.equal(row.status, 200, JSON.stringify(row.body))
  assert.equal((await patch('participants', row.body.id, s.admin.token, { user: victim.id })).status, 400)
  const stored = await api('GET', `/api/collections/participants/records/${row.body.id}`, su)
  assert.equal(stored.body.user, '')
})

test('#973: admin A nie zmienia pielgrzymki, e-maila ani hasła cudzego konta', async () => {
  const s = await setup()
  const generated = `test-${uid()}`
  const foreign = await patch('users', s.userB.id, s.admin.token, { assigned_pilgrimage: s.pgA.id })
  assert.ok([403, 404].includes(foreign.status), `konto z B: ${foreign.status}`)
  for (const body of [
    { email: `zmiana-${uid()}@example.com` },
    { password: generated, passwordConfirm: generated },
  ]) {
    const own = await patch('users', s.userA2.id, s.admin.token, body)
    assert.ok([400, 403, 404].includes(own.status), `${Object.keys(body)[0]}: ${own.status}`)
  }
})

test('#973: admin wiąże konto własnej pielgrzymki i konto bez pielgrzymki, opiekun działa dalej', async () => {
  const s = await setup()
  const own = await createAccount('v973-own', s.pgA.id)
  const row = await createParticipant(s.admin.token, participantBody(s))
  const linked = await patch('participants', row.body.id, s.admin.token, { user: own.id })
  assert.equal(linked.status, 200, JSON.stringify(linked.body))
  assert.equal((await loginCode(s.guardian.token, own.id)).status, 200)

  const unassigned = await createAccount('v973-wait', '')
  const waiting = await createParticipant(s.admin.token, participantBody(s, { user: unassigned.id }))
  assert.equal(waiting.status, 200, JSON.stringify(waiting.body))
})

test('#973: admin A prowadzi zapis osoby, której konto należy do B, bez zmiany pola user', async () => {
  const s = await setup()
  const person = await createAccount('v973-multi', s.pgB.id)
  const session = await loginAs(base, person.email)
  const row = await createParticipant(
    session.token,
    participantBody(s, {
      user: person.id,
      group: '',
      military_unit: '1 Brygada Testowa',
      rank: 'kapral',
      position: 'kierowca',
      consent_image: true,
    }),
  )
  assert.equal(row.status, 200, JSON.stringify(row.body))
  const managed = await patch('participants', row.body.id, s.admin.token, {
    status: 'confirmed',
    group: s.groupA1.id,
    user: person.id,
  })
  assert.equal(managed.status, 200, JSON.stringify(managed.body))
  assert.equal((await loginCode(s.guardian.token, person.id)).status, 403)
})

test('#973: superadmin nadal wiąże konto z dowolnej pielgrzymki', async () => {
  const s = await setup()
  const person = await createAccount('v973-super', s.pgB.id)
  const row = await createParticipant(s.superadmin.token, participantBody(s, { user: person.id }))
  assert.equal(row.status, 200, JSON.stringify(row.body))
})

test('#973: admin A nie przypisuje do siebie konta bez pielgrzymki, które ma zapis w B', async () => {
  const s = await setup()
  const person = await createAccount('v973-claim', '')
  const row = await createParticipant(
    su,
    participantBody(s, { user: person.id, pilgrimage: s.pgB.id, group: '', status: 'confirmed' }),
  )
  assert.equal(row.status, 200, JSON.stringify(row.body))
  const claim = () => patch('users', person.id, s.admin.token, { assigned_pilgrimage: s.pgA.id })
  assert.equal((await claim()).status, 403)
  assert.equal((await loginCode(s.admin.token, person.id)).status, 403)

  // Po anulowaniu zapisu w B zwykłe przypisanie działa.
  assert.equal((await patch('participants', row.body.id, su, { status: 'cancelled' })).status, 200)
  assert.equal((await claim()).status, 200)
})

test('#973: admin A usuwa zapis osoby z B, ale nie jej konto', async () => {
  const s = await setup()
  const person = await createAccount('v973-delete', s.pgB.id)
  const row = await createParticipant(su, participantBody(s, { user: person.id, status: 'confirmed' }))
  assert.equal(row.status, 200, JSON.stringify(row.body))
  const removed = await api('POST', '/api/ordynariat/delete-participant', s.admin.token, {
    participantId: row.body.id,
    confirmationName: 'Testowa',
  })
  assert.equal(removed.status, 200, JSON.stringify(removed.body))
  const get = (collection, id) => api('GET', `/api/collections/${collection}/records/${id}`, su)
  assert.equal((await get('participants', row.body.id)).status, 404)
  assert.equal((await get('users', person.id)).status, 200)
})
