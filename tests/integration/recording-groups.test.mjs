// Issue #582 / ADR-0102: nagrania per grupa.
// `recording_categories.groups` decyduje, kto widzi kategorię i jej nagrania.
// Sam plik audio jest publiczny po URL z założenia ADR-0069 (URL jest kluczem
// cache offline); reguła view decyduje o ujawnieniu nazwy pliku.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'

const server = await ensureTestServer({ port: 8133, env: { TZ: 'UTC' } })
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
  const email = `nagr-${role}-${uid()}@example.com`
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
  const grp = async (name, order) =>
    (
      await api('POST', '/api/collections/groups/records', su, {
        pilgrimage: p1.id,
        name,
        color: '#112233',
        sort_order: order,
      })
    ).body.id
  const gA = await grp('Grupa A', 1)
  const gB = await grp('Grupa B', 2)

  ctx.p1 = p1.id
  ctx.gA = gA
  ctx.gB = gB
  ctx.admin = await makeUser('admin', p1.id)
  ctx.guardianA = await makeUser('opiekun', p1.id, { guardian_group: gA })
  ctx.pilgrimA = await makeUser('user', p1.id)
  ctx.pilgrimB = await makeUser('user', p1.id)
  ctx.pilgrimNone = await makeUser('user', p1.id)
  ctx.pilgrimCancelled = await makeUser('user', p1.id)
  await makeParticipant(ctx.pilgrimA.id, p1.id, gA, 'confirmed')
  await makeParticipant(ctx.pilgrimB.id, p1.id, gB, 'confirmed')
  await makeParticipant(ctx.pilgrimCancelled.id, p1.id, gA, 'cancelled')

  const category = async (name, groups) => {
    const r = await api('POST', '/api/collections/recording_categories/records', ctx.admin.token, {
      pilgrimage: p1.id,
      name,
      groups,
    })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    return r.body.id
  }
  const catGeneral = await category('Ogólna', [])
  const catA = await category('Kategoria A', [gA])
  const catB = await category('Kategoria B', [gB])

  const recording = async (cat, title) => {
    const r = await api('POST', '/api/collections/recordings/records', ctx.admin.token, {
      category: cat,
      title,
      status: 'ready',
    })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    return r.body.id
  }
  const recGeneral = await recording(catGeneral, 'Nagranie ogólne')
  const recA = await recording(catA, 'Nagranie A')
  const recB = await recording(catB, 'Nagranie B')

  Object.assign(ctx, { catGeneral, catA, catB, recGeneral, recA, recB, ready: true })
  return ctx
}

const categories = (token) => api('GET', '/api/collections/recording_categories/records?perPage=100', token)
const recordings = (token) => api('GET', '/api/collections/recordings/records?perPage=100', token)

test('nagrania: pielgrzym grupy A widzi kategorie ogólne i swojej grupy, nie cudze', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await categories(c.pilgrimA.token)), [c.catGeneral, c.catA].sort())
  assert.deepEqual(idsOf(await recordings(c.pilgrimA.token)), [c.recGeneral, c.recA].sort())
  assert.deepEqual(idsOf(await categories(c.pilgrimB.token)), [c.catGeneral, c.catB].sort())
  assert.deepEqual(idsOf(await recordings(c.pilgrimB.token)), [c.recGeneral, c.recB].sort())
})

test('nagrania: NEGATYWNY - kategoria i nagranie grupy B niedostępne z widoku', async () => {
  const c = await setup()
  denied(await api('GET', `/api/collections/recording_categories/records/${c.catB}`, c.pilgrimA.token))
  denied(await api('GET', `/api/collections/recordings/records/${c.recB}`, c.pilgrimA.token))
})

test('nagrania: pielgrzym bez grupy widzi tylko kategorie ogólne', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await categories(c.pilgrimNone.token)), [c.catGeneral])
  assert.deepEqual(idsOf(await recordings(c.pilgrimNone.token)), [c.recGeneral])
})

test('nagrania: uczestnik cancelled nie widzi kategorii swojej grupy', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await categories(c.pilgrimCancelled.token)), [c.catGeneral])
})

test('nagrania: opiekun widzi kategorie ogólne i swojej grupy', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await categories(c.guardianA.token)), [c.catGeneral, c.catA].sort())
  assert.deepEqual(idsOf(await recordings(c.guardianA.token)), [c.recGeneral, c.recA].sort())
})

test('nagrania: admin pielgrzymki widzi wszystkie kategorie', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await categories(c.admin.token)), [c.catGeneral, c.catA, c.catB].sort())
})

