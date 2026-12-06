// Issue #360 / ADR-0065: linki do zasobów zewnętrznych (dysk) per grupa.
// Reguły API decydują, kto widzi link - UI tylko pokazuje to, co API zwróci:
// - pielgrzym: linki ogólne (bez grup) + linki swoich grup, tylko jako aktywny uczestnik;
// - opiekun: linki ogólne + linki swojej grupy (`guardian_group`);
// - admin pielgrzymki i superadmin: wszystkie linki pielgrzymki;
// - zapis (create/update/delete): tylko admin pielgrzymki i superadmin;
// - anonim: nic.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'

const server = await ensureTestServer({ port: 8124, env: { TZ: 'UTC' } })
after(() => server.cleanup())
const base = server.base
const su = await superToken(base)

const api = async (method, path, token, body) => {
  const r = await fetch(base + path, {
    method,
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: token } : {}),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const txt = await r.text()
  return { status: r.status, body: txt ? JSON.parse(txt) : null }
}
const denied = (r) => assert.ok([400, 403, 404].includes(r.status), `oczekiwano odmowy, jest ${r.status}`)
const idsOf = (r) => (r.body?.items || []).map((i) => i.id).sort()

const pilgrimagePayload = (name) => ({
  name,
  slug: `t-${uid()}`,
  edition: 2026,
  start_date: '2026-08-15 06:00:00.000Z',
  end_date: '2026-08-20 18:00:00.000Z',
  status: 'published',
  enrollment_open: true,
  collect_pesel: true,
  retention_months: 12,
})

async function makeUser(role, pilgrimageId, extra = {}) {
  const email = `dysk-${role}-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', su, {
    email,
    password: 'haslo-testowe-12345',
    passwordConfirm: 'haslo-testowe-12345',
    verified: true,
    role: 'user',
    consent_marketing: false,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const patched = await api('PATCH', `/api/collections/users/records/${created.body.id}`, su, {
    role,
    assigned_pilgrimage: pilgrimageId,
    ...extra,
  })
  assert.equal(patched.status, 200, `PATCH roli ${role}: ${JSON.stringify(patched.body)}`)
  const imp = await api('POST', `/api/collections/users/impersonate/${created.body.id}`, su)
  assert.equal(imp.status, 200, JSON.stringify(imp.body))
  return { id: created.body.id, token: imp.body.token }
}

async function makeParticipant(userId, pilgrimageId, groupId, status) {
  const r = await api('POST', '/api/collections/participants/records', su, {
    user: userId,
    pilgrimage: pilgrimageId,
    group: groupId,
    first_name: 'Jan',
    last_name: 'Testowy',
    email: `uczestnik-${uid()}@example.com`,
    phone: '600100200',
    consent_processing: true,
    consent_image: true,
    status,
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body.id
}

const ctx = {}
async function setup() {
  if (ctx.ready) return ctx
  const p1 = (await api('POST', '/api/collections/pilgrimages/records', su, pilgrimagePayload('P1'))).body
  const p2 = (await api('POST', '/api/collections/pilgrimages/records', su, pilgrimagePayload('P2'))).body
  const grp = async (pg, name, order) =>
    (
      await api('POST', '/api/collections/groups/records', su, {
        pilgrimage: pg,
        name,
        color: '#112233',
        sort_order: order,
      })
    ).body.id
  const gA = await grp(p1.id, 'Grupa A', 1)
  const gB = await grp(p1.id, 'Grupa B', 2)

  ctx.p1 = p1.id
  ctx.p2 = p2.id
  ctx.gA = gA
  ctx.gB = gB
  ctx.admin = await makeUser('admin', p1.id)
  ctx.adminOther = await makeUser('admin', p2.id)
  ctx.guardianA = await makeUser('opiekun', p1.id, { guardian_group: gA })
  ctx.pilgrimA = await makeUser('user', p1.id)
  ctx.pilgrimB = await makeUser('user', p1.id)
  ctx.pilgrimCancelled = await makeUser('user', p1.id)
  ctx.pilgrimNone = await makeUser('user', p1.id)
  ctx.pilgrimP2 = await makeUser('user', p2.id)
  await makeParticipant(ctx.pilgrimA.id, p1.id, gA, 'confirmed')
  await makeParticipant(ctx.pilgrimB.id, p1.id, gB, 'confirmed')
  await makeParticipant(ctx.pilgrimCancelled.id, p1.id, gA, 'cancelled')
  // Regresja: aktywny uczestnik innej pielgrzymki nie może blokować dostępu w P1
  // (PocketBase kompilował `=`/`!=` na złączeniu do NOT EXISTS po całej tabeli).
  const gP2 = await grp(p2.id, 'Grupa P2', 1)
  await makeParticipant(ctx.pilgrimP2.id, p2.id, gP2, 'confirmed')

  const create = async (token, payload) => api('POST', '/api/collections/drive_links/records', token, payload)
  const general1 = await create(ctx.admin.token, {
    pilgrimage: p1.id,
    description: 'Zdjęcia ogólne',
    url: 'https://drive.google.com/drive/folders/ogolne',
    groups: [],
    sort_order: 1,
  })
  assert.equal(general1.status, 200, JSON.stringify(general1.body))
  const linkA = await create(ctx.admin.token, {
    pilgrimage: p1.id,
    description: 'Nuty grupy A',
    url: 'https://onedrive.live.com/grupa-a',
    groups: [gA],
    sort_order: 2,
  })
  assert.equal(linkA.status, 200, JSON.stringify(linkA.body))
  const linkB = await create(ctx.admin.token, {
    pilgrimage: p1.id,
    description: 'Lista grupy B',
    url: 'https://drive.google.com/drive/folders/grupa-b',
    groups: [gB],
    sort_order: 3,
  })
  assert.equal(linkB.status, 200, JSON.stringify(linkB.body))
  const linkAB = await create(ctx.admin.token, {
    pilgrimage: p1.id,
    description: 'Wspólne dla A i B',
    url: 'https://drive.google.com/drive/folders/ab',
    groups: [gA, gB],
    sort_order: 4,
  })
  assert.equal(linkAB.status, 200, JSON.stringify(linkAB.body))
  const linkP2 = await create(ctx.adminOther.token, {
    pilgrimage: p2.id,
    description: 'Ogólne P2',
    url: 'https://drive.google.com/drive/folders/p2',
    groups: [],
    sort_order: 1,
  })
  assert.equal(linkP2.status, 200, JSON.stringify(linkP2.body))

  ctx.general1 = general1.body.id
  ctx.linkA = linkA.body.id
  ctx.linkB = linkB.body.id
  ctx.linkAB = linkAB.body.id
  ctx.linkP2 = linkP2.body.id
  ctx.ready = true
  return ctx
}

const list = (token) => api('GET', '/api/collections/drive_links/records?perPage=100', token)

test('dysk: pielgrzym grupy A widzi linki ogólne i swojej grupy, nie cudze', async () => {
  const c = await setup()
  const r = await list(c.pilgrimA.token)
  assert.equal(r.status, 200)
  assert.deepEqual(idsOf(r), [c.general1, c.linkA, c.linkAB].sort())
})

test('dysk: pielgrzym grupy B widzi linki ogólne i swojej grupy (multi-grupa)', async () => {
  const c = await setup()
  const r = await list(c.pilgrimB.token)
  assert.deepEqual(idsOf(r), [c.general1, c.linkB, c.linkAB].sort())
})

test('dysk: NEGATYWNY - pielgrzym nie dostaje linku grupy B z listy ani z bezpośredniego widoku', async () => {
  const c = await setup()
  const r = await list(c.pilgrimA.token)
  assert.ok(!idsOf(r).includes(c.linkB), 'link grupy B wyciekł na listę pielgrzyma A')
  const direct = await api('GET', `/api/collections/drive_links/records/${c.linkB}`, c.pilgrimA.token)
  denied(direct)
  assert.ok(!JSON.stringify(direct.body || {}).includes('Lista grupy B'), 'treść linku B w odpowiedzi')
})

test('dysk: NEGATYWNY - filtr po id cudzego linku daje pustą listę', async () => {
  const c = await setup()
  const r = await api(
    'GET',
    `/api/collections/drive_links/records?perPage=100&filter=${encodeURIComponent(`id='${c.linkB}'`)}`,
    c.pilgrimA.token,
  )
  assert.equal(r.status, 200)
  assert.deepEqual(idsOf(r), [])
})

test('dysk: pielgrzym innej pielgrzymki nie widzi linków P1, widzi tylko ogólne P2', async () => {
  const c = await setup()
  const r = await list(c.pilgrimP2.token)
  assert.deepEqual(idsOf(r), [c.linkP2])
})

test('dysk: pielgrzym bez rekordu uczestnika widzi tylko linki ogólne', async () => {
  const c = await setup()
  const r = await list(c.pilgrimNone.token)
  assert.deepEqual(idsOf(r), [c.general1])
})

test('dysk: uczestnik ze statusem cancelled nie widzi linku swojej grupy', async () => {
  const c = await setup()
  const r = await list(c.pilgrimCancelled.token)
  assert.deepEqual(idsOf(r), [c.general1])
})

test('dysk: utrata aktywnego statusu (confirmed -> cancelled) odbiera dostęp do linku grupy', async () => {
  const c = await setup()
  const extra = await makeUser('user', c.p1)
  const part = await makeParticipant(extra.id, c.p1, c.gA, 'confirmed')
  assert.ok(idsOf(await list(extra.token)).includes(c.linkA), 'przed zmianą statusu widzi link grupy')
  const patched = await api('PATCH', `/api/collections/participants/records/${part}`, su, {
    status: 'cancelled',
  })
  assert.equal(patched.status, 200, JSON.stringify(patched.body))
  assert.deepEqual(idsOf(await list(extra.token)), [c.general1])
})

test('dysk: opiekun widzi linki ogólne i swojej grupy, nie cudze', async () => {
  const c = await setup()
  const r = await list(c.guardianA.token)
  assert.deepEqual(idsOf(r), [c.general1, c.linkA, c.linkAB].sort())
})

test('dysk: admin pielgrzymki widzi wszystkie linki swojej pielgrzymki, nie P2', async () => {
  const c = await setup()
  const r = await list(c.admin.token)
  assert.deepEqual(idsOf(r), [c.general1, c.linkA, c.linkB, c.linkAB].sort())
})

test('dysk: anonim nie widzi żadnego linku', async () => {
  await setup()
  const r = await list(undefined)
  if (r.status === 200) assert.deepEqual(idsOf(r), [])
  else denied(r)
})

test('dysk: NEGATYWNY - pielgrzym nie może utworzyć, zmienić ani usunąć linku', async () => {
  const c = await setup()
  const created = await api('POST', '/api/collections/drive_links/records', c.pilgrimA.token, {
    pilgrimage: c.p1,
    description: 'Podrzucony',
    url: 'https://drive.google.com/drive/folders/x',
    groups: [],
  })
  denied(created)
  denied(
    await api('PATCH', `/api/collections/drive_links/records/${c.general1}`, c.pilgrimA.token, {
      description: 'Zmieniony',
    }),
  )
  denied(await api('DELETE', `/api/collections/drive_links/records/${c.general1}`, c.pilgrimA.token))
  const still = await api('GET', `/api/collections/drive_links/records/${c.general1}`, c.admin.token)
  assert.equal(still.body.description, 'Zdjęcia ogólne')
})

test('dysk: NEGATYWNY - opiekun nie może zapisać linku', async () => {
  const c = await setup()
  denied(
    await api('POST', '/api/collections/drive_links/records', c.guardianA.token, {
      pilgrimage: c.p1,
      description: 'Opiekun',
      url: 'https://drive.google.com/drive/folders/y',
      groups: [c.gA],
    }),
  )
})

test('dysk: NEGATYWNY - admin innej pielgrzymki nie może dodać linku do P1', async () => {
  const c = await setup()
  denied(
    await api('POST', '/api/collections/drive_links/records', c.adminOther.token, {
      pilgrimage: c.p1,
      description: 'Obca pielgrzymka',
      url: 'https://drive.google.com/drive/folders/z',
      groups: [],
    }),
  )
})

test('dysk: admin pielgrzymki dodaje, edytuje i usuwa link', async () => {
  const c = await setup()
  const created = await api('POST', '/api/collections/drive_links/records', c.admin.token, {
    pilgrimage: c.p1,
    description: 'Tymczasowy',
    url: 'https://drive.google.com/drive/folders/tmp',
    groups: [c.gB],
    sort_order: 9,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const patched = await api(
    'PATCH',
    `/api/collections/drive_links/records/${created.body.id}`,
    c.admin.token,
    {
      description: 'Tymczasowy po edycji',
    },
  )
  assert.equal(patched.status, 200, JSON.stringify(patched.body))
  const removed = await api(
    'DELETE',
    `/api/collections/drive_links/records/${created.body.id}`,
    c.admin.token,
  )
  assert.equal(removed.status, 204, JSON.stringify(removed.body))
})

test('dysk: walidacja - odrzuca javascript:, ftp: i puste pola, przyjmuje https', async () => {
  const c = await setup()
  const common = { pilgrimage: c.p1, description: 'Test', groups: [] }
  for (const url of [
    'javascript:alert(1)',
    'ftp://example.com/plik',
    'data:text/html,hi',
    'drive.google.com/x',
  ]) {
    denied(await api('POST', '/api/collections/drive_links/records', c.admin.token, { ...common, url }))
  }
  denied(
    await api('POST', '/api/collections/drive_links/records', c.admin.token, {
      ...common,
      description: '',
      url: 'https://drive.google.com/x',
    }),
  )
  denied(
    await api('POST', '/api/collections/drive_links/records', c.admin.token, {
      ...common,
      description: 'a'.repeat(301),
      url: 'https://drive.google.com/x',
    }),
  )
  const ok = await api('POST', '/api/collections/drive_links/records', c.admin.token, {
    ...common,
    description: 'Poprawny',
    url: 'HTTPS://drive.google.com/x',
  })
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
})
