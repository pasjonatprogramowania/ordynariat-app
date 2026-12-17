// Issue #582 / ADR-0104: aktualności per grupa.
// Reguły API decydują, kto widzi wpis - UI pokazuje tylko to, co API zwróci:
// - pielgrzym: wpisy całej pielgrzymki (puste `groups`) + wpisy swoich grup,
//   tylko jako aktywny uczestnik opublikowanej pielgrzymki i opublikowanego wpisu;
// - opiekun: wpisy ogólne + swoich grup (także szkice, jak dotąd);
// - admin pielgrzymki i superadmin: wszystkie wpisy swojej pielgrzymki.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'

const server = await ensureTestServer({ port: 8131, env: { TZ: 'UTC' } })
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
  const email = `news-${role}-${uid()}@example.com`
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
  await makeParticipant(ctx.pilgrimA.id, p1.id, gA, 'confirmed')
  await makeParticipant(ctx.pilgrimB.id, p1.id, gB, 'confirmed')
  await makeParticipant(ctx.pilgrimCancelled.id, p1.id, gA, 'cancelled')

  const create = async (token, payload) => api('POST', '/api/collections/news/records', token, payload)
  const general = await create(ctx.admin.token, {
    pilgrimage: p1.id,
    title: 'Ogólna aktualność',
    body: 'Dla wszystkich',
    is_published: true,
    groups: [],
  })
  assert.equal(general.status, 200, JSON.stringify(general.body))
  const newsA = await create(ctx.admin.token, {
    pilgrimage: p1.id,
    title: 'Aktualność grupy A',
    body: 'Tylko A',
    is_published: true,
    groups: [gA],
  })
  assert.equal(newsA.status, 200, JSON.stringify(newsA.body))
  const newsB = await create(ctx.admin.token, {
    pilgrimage: p1.id,
    title: 'Aktualność grupy B',
    body: 'Tylko B',
    is_published: true,
    groups: [gB],
  })
  assert.equal(newsB.status, 200, JSON.stringify(newsB.body))
  const newsAB = await create(ctx.admin.token, {
    pilgrimage: p1.id,
    title: 'Wspólna A i B',
    body: 'A i B',
    is_published: true,
    groups: [gA, gB],
  })
  assert.equal(newsAB.status, 200, JSON.stringify(newsAB.body))
  const draftA = await create(ctx.admin.token, {
    pilgrimage: p1.id,
    title: 'Szkic grupy A',
    body: 'Nieopublikowany',
    is_published: false,
    groups: [gA],
  })
  assert.equal(draftA.status, 200, JSON.stringify(draftA.body))
  const generalP2 = await create(ctx.adminOther.token, {
    pilgrimage: p2.id,
    title: 'Aktualność P2',
    body: 'Inna pielgrzymka',
    is_published: true,
    groups: [],
  })
  assert.equal(generalP2.status, 200, JSON.stringify(generalP2.body))

  ctx.general = general.body.id
  ctx.newsA = newsA.body.id
  ctx.newsB = newsB.body.id
  ctx.newsAB = newsAB.body.id
  ctx.draftA = draftA.body.id
  ctx.generalP2 = generalP2.body.id
  ctx.ready = true
  return ctx
}

const list = (token) => api('GET', '/api/collections/news/records?perPage=100', token)

test('aktualności: pielgrzym grupy A widzi wpisy ogólne i swojej grupy, nie cudze', async () => {
  const c = await setup()
  const r = await list(c.pilgrimA.token)
  assert.equal(r.status, 200)
  assert.deepEqual(idsOf(r), [c.general, c.newsA, c.newsAB].sort())
})

test('aktualności: pielgrzym grupy B widzi wpisy ogólne i swojej grupy (multi-grupa)', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await list(c.pilgrimB.token)), [c.general, c.newsB, c.newsAB].sort())
})

test('aktualności: NEGATYWNY - pielgrzym nie dostaje wpisu grupy B z listy ani z widoku', async () => {
  const c = await setup()
  assert.ok(!idsOf(await list(c.pilgrimA.token)).includes(c.newsB), 'wpis grupy B wyciekł')
  const direct = await api('GET', `/api/collections/news/records/${c.newsB}`, c.pilgrimA.token)
  denied(direct)
  assert.ok(!JSON.stringify(direct.body || {}).includes('Tylko B'), 'treść wpisu B w odpowiedzi')
})

test('aktualności: NEGATYWNY - filtr po id cudzego wpisu daje pustą listę', async () => {
  const c = await setup()
  const r = await api(
    'GET',
    `/api/collections/news/records?perPage=100&filter=${encodeURIComponent(`id='${c.newsB}'`)}`,
    c.pilgrimA.token,
  )
  assert.equal(r.status, 200)
  assert.deepEqual(idsOf(r), [])
})

test('aktualności: pielgrzym bez grupy widzi tylko wpisy ogólne', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await list(c.pilgrimNone.token)), [c.general])
})

test('aktualności: uczestnik cancelled nie widzi wpisów swojej grupy', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await list(c.pilgrimCancelled.token)), [c.general])
})

test('aktualności: szkic grupy A jest niewidoczny dla pielgrzyma, widoczny dla opiekuna A', async () => {
  const c = await setup()
  assert.ok(!idsOf(await list(c.pilgrimA.token)).includes(c.draftA))
  const guardian = await list(c.guardianA.token)
  assert.deepEqual(idsOf(guardian), [c.general, c.newsA, c.newsAB, c.draftA].sort())
})

test('aktualności: opiekun nie widzi wpisu innej grupy', async () => {
  const c = await setup()
  assert.ok(!idsOf(await list(c.guardianA.token)).includes(c.newsB))
})

test('aktualności: admin pielgrzymki widzi wszystkie wpisy P1, nie P2', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await list(c.admin.token)), [c.general, c.newsA, c.newsB, c.newsAB, c.draftA].sort())
})

test('aktualności: NEGATYWNY - pielgrzym nie może utworzyć wpisu', async () => {
  const c = await setup()
  denied(
    await api('POST', '/api/collections/news/records', c.pilgrimA.token, {
      pilgrimage: c.p1,
      title: 'Podrzucony',
      body: 'x',
      groups: [c.gA],
    }),
  )
})
