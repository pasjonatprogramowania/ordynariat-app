// Issue #582 / ADR-0104: plan per grupa.
// Dzień z `groups` widzą tylko te grupy; wydarzenie dziedziczy widoczność dnia
// i dodatkowo zawęża do swoich grup. Reguły API decydują, UI tylko wyświetla.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'

const server = await ensureTestServer({ port: 8132, env: { TZ: 'UTC' } })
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
  const email = `plan-${role}-${uid()}@example.com`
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
  ctx.pilgrimA = await makeUser('user', p1.id)
  ctx.pilgrimB = await makeUser('user', p1.id)
  ctx.pilgrimNone = await makeUser('user', p1.id)
  ctx.pilgrimCancelled = await makeUser('user', p1.id)
  await makeParticipant(ctx.pilgrimA.id, p1.id, gA, 'confirmed')
  await makeParticipant(ctx.pilgrimB.id, p1.id, gB, 'confirmed')
  await makeParticipant(ctx.pilgrimCancelled.id, p1.id, gA, 'cancelled')

  const day = async (n, groups) => {
    const r = await api('POST', '/api/collections/plan_days/records', ctx.admin.token, {
      pilgrimage: p1.id,
      date: `2026-08-1${n} 06:00:00.000Z`,
      day_number: n,
      title: `Dzień ${n}`,
      is_published: true,
      groups,
    })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    return r.body.id
  }
  const common = await day(1, [])
  const dayA = await day(2, [gA])
  const dayB = await day(3, [gB])
  const dayAB = await day(4, [gA, gB])

  const event = async (dayId, slug, groups) => {
    const r = await api('POST', '/api/collections/events/records', ctx.admin.token, {
      pilgrimage: p1.id,
      day: dayId,
      slug,
      title: slug,
      type: 'other',
      starts_at: '2026-08-15 08:00:00.000Z',
      groups,
    })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    return r.body.id
  }
  const evCommon = await event(common, 'ev-common', [])
  const evA = await event(common, 'ev-a', [gA])
  const evB = await event(common, 'ev-b', [gB])
  const evInDayA = await event(dayA, 'ev-in-day-a', [])
  const evInDayB = await event(dayB, 'ev-in-day-b', [])
  const evInDayABForA = await event(dayAB, 'ev-day-ab-a', [gA])
  const evInDayABForB = await event(dayAB, 'ev-day-ab-b', [gB])

  Object.assign(ctx, {
    common,
    dayA,
    dayB,
    dayAB,
    evCommon,
    evA,
    evB,
    evInDayA,
    evInDayB,
    evInDayABForA,
    evInDayABForB,
    ready: true,
  })
  return ctx
}

const days = (token) => api('GET', '/api/collections/plan_days/records?perPage=100', token)
const events = (token) => api('GET', '/api/collections/events/records?perPage=100', token)

test('plan: pielgrzym grupy A widzi dzień wspólny i dni swoich grup', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await days(c.pilgrimA.token)), [c.common, c.dayA, c.dayAB].sort())
  assert.deepEqual(idsOf(await days(c.pilgrimB.token)), [c.common, c.dayB, c.dayAB].sort())
})

test('plan: wydarzenie dziedziczy dzień i zawęża do swoich grup', async () => {
  const c = await setup()
  const r = await events(c.pilgrimA.token)
  assert.equal(r.status, 200)
  assert.deepEqual(idsOf(r), [c.evCommon, c.evA, c.evInDayA, c.evInDayABForA].sort())
  assert.deepEqual(
    idsOf(await events(c.pilgrimB.token)),
    [c.evCommon, c.evB, c.evInDayB, c.evInDayABForB].sort(),
  )
})

test('plan: NEGATYWNY - wydarzenie i dzień innej grupy niedostępne z widoku', async () => {
  const c = await setup()
  denied(await api('GET', `/api/collections/plan_days/records/${c.dayB}`, c.pilgrimA.token))
  denied(await api('GET', `/api/collections/events/records/${c.evB}`, c.pilgrimA.token))
  denied(await api('GET', `/api/collections/events/records/${c.evInDayB}`, c.pilgrimA.token))
})

test('plan: pielgrzym bez grupy widzi tylko dzień i wydarzenia wspólne', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await days(c.pilgrimNone.token)), [c.common])
  assert.deepEqual(idsOf(await events(c.pilgrimNone.token)), [c.evCommon])
})

test('plan: uczestnik cancelled nie widzi planu swojej grupy', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await days(c.pilgrimCancelled.token)), [c.common])
  assert.deepEqual(idsOf(await events(c.pilgrimCancelled.token)), [c.evCommon])
})

test('plan: admin pielgrzymki widzi wszystkie dni i wydarzenia', async () => {
  const c = await setup()
  assert.deepEqual(idsOf(await days(c.admin.token)), [c.common, c.dayA, c.dayB, c.dayAB].sort())
  assert.equal((await events(c.admin.token)).body.totalItems, 7)
})
