// ADR-0042: rola opiekuna grupy (read-only + aktualności).
// Wymaga Dockera (PocketBase w kontenerze) — koordynator uruchamia przez
// tests/integration/run-all.mjs albo: node --test tests/integration/guardian-role.test.mjs
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8106,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1035',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
  },
})
after(() => cleanup())
const sink = await startSink(1035)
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
  const mkParticipant = async (pilgrimage, group, n) =>
    (
      await api('POST', '/api/collections/participants/records', su, {
        pilgrimage,
        group,
        first_name: `Jan${n}`,
        last_name: 'Testowy',
        email: `p-${n}-${uid()}@example.com`,
        phone: '600100200',
        status: 'confirmed',
        consent_processing: true,
      })
    ).body
  const pA1 = await mkParticipant(pgA.id, groupA1.id, 'a1')
  const pA2 = await mkParticipant(pgA.id, groupA2.id, 'a2')
  const pB = await mkParticipant(pgB.id, groupB.id, 'b1')

  const guardianEmail = `guardian-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', su, {
    email: guardianEmail,
    role: 'opiekun',
    assigned_pilgrimage: pgA.id,
    guardian_group: groupA1.id,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  assert.equal(created.status, 200, `konto opiekuna: ${JSON.stringify(created.body)}`)
  assert.equal(created.body.role, 'opiekun')
  assert.equal(created.body.guardian_group, groupA1.id)
  const guardian = await loginAs(base, guardianEmail)
  assert.equal(guardian.user.role, 'opiekun')
  const plain = await loginAs(base, `plain-${uid()}@example.com`)
  state = { pgA, pgB, groupA1, groupA2, groupB, pA1, pA2, pB, guardian, plain }
  return state
}

test('ADR-0042: opiekun widzi wyłącznie uczestników swojej grupy', async () => {
  const s = await setup()
  const list = await api('GET', '/api/collections/participants/records?perPage=50', s.guardian.token)
  assert.equal(list.status, 200)
  assert.ok(list.body.totalItems >= 1, 'własna grupa widoczna')
  for (const item of list.body.items) {
    assert.equal(item.group, s.groupA1.id, `obcy uczestnik na liście: ${item.id}`)
  }
  assert.ok(!list.body.items.some((i) => i.id === s.pA2.id), 'brak uczestnika obcej grupy')
  assert.ok(!list.body.items.some((i) => i.id === s.pB.id), 'brak uczestnika obcej pielgrzymki')
})

test('ADR-0042: opiekun otwiera profil ze swojej grupy, obcego nie (404)', async () => {
  const s = await setup()
  const own = await api('GET', `/api/collections/participants/records/${s.pA1.id}`, s.guardian.token)
  assert.equal(own.status, 200)
  assert.equal(own.body.first_name, 'Jana1')
  const foreign = await api('GET', `/api/collections/participants/records/${s.pA2.id}`, s.guardian.token)
  assert.equal(foreign.status, 404)
})

test('ADR-0042: opiekun NIE edytuje uczestnika ani go nie tworzy (403/404)', async () => {
  const s = await setup()
  const patch = await api('PATCH', `/api/collections/participants/records/${s.pA1.id}`, s.guardian.token, {
    phone: '600999999',
  })
  assert.ok([403, 404].includes(patch.status), `PATCH uczestnika: ${patch.status}`)
  const create = await api('POST', '/api/collections/participants/records', s.guardian.token, {
    pilgrimage: s.pgA.id,
    group: s.groupA1.id,
    user: s.guardian.user.id,
    first_name: 'Jan',
    last_name: 'Testowy',
    email: `g-${uid()}@example.com`,
    phone: '600100200',
    status: 'pending',
    consent_processing: true,
  })
  assert.ok([400, 403, 404].includes(create.status), `POST uczestnika: ${create.status}`)
})

test('ADR-0042: opiekun tworzy news (200), ale go NIE edytuje (403/404)', async () => {
  const s = await setup()
  const created = await api('POST', '/api/collections/news/records', s.guardian.token, {
    pilgrimage: s.pgA.id,
    title: `Aktualność ${uid()}`,
    body: 'Zbiórka o 6:00.',
    is_published: true,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const patch = await api('PATCH', `/api/collections/news/records/${created.body.id}`, s.guardian.token, {
    body: 'Zbiórka o 7:00.',
  })
  assert.ok([403, 404].includes(patch.status), `PATCH news: ${patch.status}`)
  const foreign = await api('POST', '/api/collections/news/records', s.guardian.token, {
    pilgrimage: s.pgB.id,
    title: `Obca ${uid()}`,
    body: 'Nie powinno się udać.',
  })
  assert.ok([400, 403, 404].includes(foreign.status), `POST news obcej: ${foreign.status}`)
})

test('ADR-0044: opiekun widzi tylko własne konto; admin widzi też uczestników', async () => {
  const s = await setup()
  const own = await api('GET', '/api/collections/users/records?perPage=50', s.guardian.token)
  assert.equal(own.status, 200)
  assert.deepEqual(
    own.body.items.map((i) => i.id),
    [s.guardian.user.id],
    'opiekun widzi wyłącznie siebie',
  )
  const adminEmail = `guard-adm-${uid()}@example.com`
  const mkAdmin = await api('POST', '/api/collections/users/records', su, {
    email: adminEmail,
    role: 'admin',
    assigned_pilgrimage: s.pgA.id,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  assert.equal(mkAdmin.status, 200)
  const admin = await loginAs(base, adminEmail)
  const listed = await api('GET', '/api/collections/users/records?perPage=50', admin.token)
  assert.equal(listed.status, 200)
  assert.ok(
    listed.body.items.some((i) => i.id === s.guardian.user.id),
    'admin widzi opiekuna',
  )
  assert.ok(
    listed.body.items.some((i) => i.id === s.plain.user.id),
    'admin widzi konto uczestnika (ADR-0044)',
  )
})

test('ADR-0044: admin zakłada uczestnika (role=user) w swojej pielgrzymce', async () => {
  const s = await setup()
  const adminEmail = `guard-adm3-${uid()}@example.com`
  await api('POST', '/api/collections/users/records', su, {
    email: adminEmail,
    role: 'admin',
    assigned_pilgrimage: s.pgA.id,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  const admin = await loginAs(base, adminEmail)
  const email = `uczestnik-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', admin.token, {
    email,
    role: 'user',
    assigned_pilgrimage: s.pgA.id,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  assert.equal(created.body.role, 'user')
  assert.equal(created.body.assigned_pilgrimage, s.pgA.id)
})

test('ADR-0042: opiekun nie zmienia własnej grupy (404 z reguły update), admin tak', async () => {
  const s = await setup()
  const selfPatch = await api(
    'PATCH',
    `/api/collections/users/records/${s.guardian.user.id}`,
    s.guardian.token,
    { guardian_group: s.groupA2.id },
  )
  // ADR-0085: updateRule zawężona do admina, więc rekord spoza reguły update daje 404 (nie 403).
  assert.equal(selfPatch.status, 404)
  const adminEmail = `guard-adm2-${uid()}@example.com`
  await api('POST', '/api/collections/users/records', su, {
    email: adminEmail,
    role: 'admin',
    assigned_pilgrimage: s.pgA.id,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  const admin = await loginAs(base, adminEmail)
  const adminPatch = await api('PATCH', `/api/collections/users/records/${s.guardian.user.id}`, admin.token, {
    guardian_group: s.groupA2.id,
  })
  assert.equal(adminPatch.status, 200)
  const back = await api('PATCH', `/api/collections/users/records/${s.guardian.user.id}`, admin.token, {
    guardian_group: s.groupA1.id,
  })
  assert.equal(back.status, 200)
})

/** Admin zakładający opiekuna (scenariusz z panelu Użytkownicy). */
async function mkAdminLogin(pgId, prefix) {
  const email = `${prefix}-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', su, {
    email,
    role: 'admin',
    assigned_pilgrimage: pgId,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  assert.equal(created.status, 200, `konto admina: ${JSON.stringify(created.body)}`)
  const admin = await loginAs(base, email)
  assert.equal(admin.user.role, 'admin')
  return admin
}

test('ADR-0042a: admin tworzy opiekuna w swojej pielgrzymce (200)', async () => {
  const s = await setup()
  const admin = await mkAdminLogin(s.pgA.id, 'guard-mk')
  const email = `opiekun-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', admin.token, {
    email,
    role: 'opiekun',
    assigned_pilgrimage: s.pgA.id,
    guardian_group: s.groupA1.id,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  assert.equal(created.body.role, 'opiekun')
  assert.equal(created.body.guardian_group, s.groupA1.id)
  const guardian = await loginAs(base, email)
  assert.equal(guardian.user.role, 'opiekun')
})

test('ADR-0042a: opiekun z grupą obcej pielgrzymki odrzucony (400, brak konta)', async () => {
  const s = await setup()
  const admin = await mkAdminLogin(s.pgA.id, 'guard-mkx')
  const email = `opiekun-x-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', admin.token, {
    email,
    role: 'opiekun',
    assigned_pilgrimage: s.pgA.id,
    guardian_group: s.groupB.id,
  })
  assert.equal(created.status, 400, JSON.stringify(created.body))
  const check = await api(
    'GET',
    `/api/collections/users/records?filter=${encodeURIComponent(`email='${email}'`)}`,
    su,
  )
  assert.equal(check.body.totalItems, 0, 'konto nie powstało')
})

test('ADR-0042a: admin tworzy admina → rola spada do user (bez zmian)', async () => {
  const s = await setup()
  const admin = await mkAdminLogin(s.pgA.id, 'guard-mka')
  const created = await api('POST', '/api/collections/users/records', admin.token, {
    email: `adm-x-${uid()}@example.com`,
    role: 'admin',
    assigned_pilgrimage: s.pgA.id,
  })
  assert.equal(created.status, 200)
  assert.equal(created.body.role, 'user')
})

test('ADR-0042a: superadministrator aplikacji zakłada opiekuna i admina (200)', async () => {
  const s = await setup()
  const email = `appsu-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', su, {
    email,
    role: 'admin',
    is_superadmin: true,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  assert.equal(created.status, 200)
  const appSuper = await loginAs(base, email)
  const gEmail = `opiekun-su-${uid()}@example.com`
  const guardian = await api('POST', '/api/collections/users/records', appSuper.token, {
    email: gEmail,
    role: 'opiekun',
    assigned_pilgrimage: s.pgA.id,
    guardian_group: s.groupA1.id,
  })
  assert.equal(guardian.status, 200, JSON.stringify(guardian.body))
  assert.equal(guardian.body.role, 'opiekun')
  assert.equal(guardian.body.guardian_group, s.groupA1.id)
  const aEmail = `admin-su-${uid()}@example.com`
  const admin = await api('POST', '/api/collections/users/records', appSuper.token, {
    email: aEmail,
    role: 'admin',
    assigned_pilgrimage: s.pgA.id,
  })
  assert.equal(admin.status, 200, JSON.stringify(admin.body))
  assert.equal(admin.body.role, 'admin')
})

test('ADR-0042a: opiekun NIE tworzy kont (odmowa, brak rekordu)', async () => {
  const s = await setup()
  const email = `opmk-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', s.guardian.token, {
    email,
    role: 'opiekun',
    assigned_pilgrimage: s.pgA.id,
    guardian_group: s.groupA1.id,
  })
  // Odmowa reguły create przy wyrażeniu zwraca 400 (puste data), nie 403
  // (403 dotyczy wyłącznie reguły null dla superusera) - liczy się brak rekordu.
  assert.ok([400, 403, 404].includes(created.status), `opiekun tworzy: ${created.status}`)
  const check = await api(
    'GET',
    `/api/collections/users/records?filter=${encodeURIComponent(`email='${email}'`)}`,
    su,
  )
  assert.equal(check.body.totalItems, 0, 'konto powstało mimo blokady')
})

test('ADR-0042a: admin promuje usera na opiekuna w swojej pielgrzymce (200)', async () => {
  const s = await setup()
  const admin = await mkAdminLogin(s.pgA.id, 'guard-mkp')
  const email = `prom-${uid()}@example.com`
  const plain = await api('POST', '/api/collections/users/records', su, {
    email,
    role: 'user',
    assigned_pilgrimage: s.pgA.id,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  assert.equal(plain.status, 200)
  const promoted = await api('PATCH', `/api/collections/users/records/${plain.body.id}`, admin.token, {
    role: 'opiekun',
    guardian_group: s.groupA2.id,
  })
  assert.equal(promoted.status, 200, JSON.stringify(promoted.body))
  assert.equal(promoted.body.role, 'opiekun')
})

test('ADR-0042a: promocja z grupą obcą i na admina odrzucone (403)', async () => {
  const s = await setup()
  const admin = await mkAdminLogin(s.pgA.id, 'guard-mkn')
  const email = `prom2-${uid()}@example.com`
  const plain = await api('POST', '/api/collections/users/records', su, {
    email,
    role: 'user',
    assigned_pilgrimage: s.pgA.id,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  assert.equal(plain.status, 200)
  const crossGroup = await api('PATCH', `/api/collections/users/records/${plain.body.id}`, admin.token, {
    role: 'opiekun',
    guardian_group: s.groupB.id,
  })
  assert.ok([400, 403, 404].includes(crossGroup.status), `obca grupa: ${crossGroup.status}`)
  const toAdmin = await api('PATCH', `/api/collections/users/records/${plain.body.id}`, admin.token, {
    role: 'admin',
  })
  assert.ok([400, 403, 404].includes(toAdmin.status), `eskalacja: ${toAdmin.status}`)
})

test('ADR-0042 (#496): opiekun tworzy szkic news i dokumentu (200), bez edycji (403/404); pielgrzym nie widzi szkiców', async () => {
  const s = await setup()
  const pilgrimEmail = `gp-${uid()}@example.com`
  await api('POST', '/api/collections/users/records', su, {
    email: pilgrimEmail,
    role: 'user',
    assigned_pilgrimage: s.pgA.id,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  const pilgrim = await loginAs(base, pilgrimEmail)

  const draftNews = await api('POST', '/api/collections/news/records', s.guardian.token, {
    pilgrimage: s.pgA.id,
    title: `Szkic aktualności ${uid()}`,
    body: 'Treść szkicu.',
    is_published: false,
  })
  assert.equal(draftNews.status, 200, JSON.stringify(draftNews.body))
  assert.equal(draftNews.body.is_published, false)

  const pilgrimDraftNews = await api(
    'GET',
    `/api/collections/news/records/${draftNews.body.id}`,
    pilgrim.token,
  )
  assert.ok([403, 404].includes(pilgrimDraftNews.status))

  const draftDoc = await api('POST', '/api/collections/pilgrimage_documents/records', s.guardian.token, {
    pilgrimage: s.pgA.id,
    name: `Szkic dokumentu ${uid()}`,
    description: 'Opis dokumentu.',
    file_url: 'https://example.org/szkic.pdf',
    is_published: false,
  })
  assert.equal(draftDoc.status, 200, JSON.stringify(draftDoc.body))
  assert.equal(draftDoc.body.is_published, false)

  const guardianPatchDoc = await api(
    'PATCH',
    `/api/collections/pilgrimage_documents/records/${draftDoc.body.id}`,
    s.guardian.token,
    { name: 'Próba zmiany' },
  )
  assert.ok([403, 404].includes(guardianPatchDoc.status), `PATCH doc: ${guardianPatchDoc.status}`)

  const foreignDoc = await api('POST', '/api/collections/pilgrimage_documents/records', s.guardian.token, {
    pilgrimage: s.pgB.id,
    name: `Obcy dokument ${uid()}`,
    file_url: 'https://example.org/obcy.pdf',
    is_published: false,
  })
  assert.ok([400, 403, 404].includes(foreignDoc.status), `POST doc obcej: ${foreignDoc.status}`)

  const pilgrimDraftDoc = await api(
    'GET',
    `/api/collections/pilgrimage_documents/records/${draftDoc.body.id}`,
    pilgrim.token,
  )
  assert.ok([403, 404].includes(pilgrimDraftDoc.status))
})
