// C-01: testy endpointu publicznego feedu iCal + linku (kontener PB).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, makePilgrimageApi, uid } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({ port: 8111, env: { APP_ENV: 'test' } })
after(() => cleanup())

const token = await superToken(base)

// 40 znaków [a-z0-9], unikalny (min 32, max 128, regex hooka).
const tok = () => `ical${uid()}${uid()}${uid()}xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`.slice(0, 40)

async function postRecord(collection, data) {
  const r = await fetch(`${base}/api/collections/${collection}/records`, {
    method: 'POST',
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  let body = null
  try {
    body = await r.json()
  } catch {
    body = null
  }
  assert.equal(r.status, 200, `${collection}: ${JSON.stringify(body)}`)
  return body
}

// Fixtury: A (published, 2 eventy), B (published, 1 event o innym tytule), D (draft).
const tokenA = tok()
const pgA = await makePilgrimageApi(base, token, { ical_token: tokenA })
const dayA = await postRecord('plan_days', {
  pilgrimage: pgA.id,
  date: '2027-08-15 06:00:00.000Z',
  day_number: 1,
  is_published: true,
})
const evA1 = await postRecord('events', {
  pilgrimage: pgA.id,
  day: dayA.id,
  slug: `ev-${uid()}`,
  title: 'Msza polowa Alfa',
  type: 'mass',
  starts_at: '2027-08-15 04:00:00.000Z',
  ends_at: '2027-08-15 05:30:00.000Z',
  place_name: 'Ołtarz polowy',
  updated: undefined,
})
const evA2 = await postRecord('events', {
  pilgrimage: pgA.id,
  day: dayA.id,
  slug: `ev-${uid()}`,
  title: 'Apel wieczorny Alfa',
  type: 'prayer',
  starts_at: '2027-08-15 20:00:00.000Z',
})

const tokenB = tok()
const pgB = await makePilgrimageApi(base, token, { ical_token: tokenB })
const dayB = await postRecord('plan_days', {
  pilgrimage: pgB.id,
  date: '2027-08-15 06:00:00.000Z',
  day_number: 1,
  is_published: true,
})
await postRecord('events', {
  pilgrimage: pgB.id,
  day: dayB.id,
  slug: `ev-${uid()}`,
  title: 'Tytuł Beta Drugiej Pielgrzymki',
  type: 'meal',
  starts_at: '2027-08-15 12:00:00.000Z',
})

const tokenD = tok()
await makePilgrimageApi(base, token, { status: 'draft', ical_token: tokenD })

test('feed (a): 200 text/calendar, UID-y = id eventów A, brak tytułu z pielgrzymki B', async () => {
  const r = await fetch(`${base}/api/ordynariat/ical/${tokenA}/feed.ics`)
  assert.equal(r.status, 200)
  assert.ok(String(r.headers.get('content-type')).startsWith('text/calendar'))
  const body = await r.text()
  assert.equal(body.split('BEGIN:VEVENT').length - 1, 2)
  assert.ok(body.includes(`UID:${evA1.id}@ordynariat.example.org`))
  assert.ok(body.includes(`UID:${evA2.id}@ordynariat.example.org`))
  assert.ok(!body.includes('Tytuł Beta Drugiej Pielgrzymki'))
  assert.ok(body.includes('Msza — Msza polowa Alfa'))
  assert.ok(String(r.headers.get('cache-control')).includes('max-age=900'))
  assert.equal(r.headers.get('x-robots-tag'), 'noindex')
})

test('feed (b) NEGATYWNY: token z 32×a → 404, puste ciało, brak VCALENDAR', async () => {
  const r = await fetch(`${base}/api/ordynariat/ical/${'a'.repeat(32)}/feed.ics`)
  assert.equal(r.status, 404)
  const body = await r.text()
  assert.equal(body, '')
  assert.ok(!body.includes('BEGIN:VCALENDAR'))
})

test('feed (c) NEGATYWNY: token pielgrzymki draft → 404 bez danych', async () => {
  const r = await fetch(`${base}/api/ordynariat/ical/${tokenD}/feed.ics`)
  assert.equal(r.status, 404)
  assert.equal(await r.text(), '')
})

test('link (d) NEGATYWNY: bez Authorization → 401', async () => {
  const r = await fetch(`${base}/api/ordynariat/ical/link/${pgA.id}`)
  assert.equal(r.status, 401)
})

test('link (e): z auth → 200, url absolutny z tokenem', async () => {
  const r = await fetch(`${base}/api/ordynariat/ical/link/${pgA.id}`, { headers: { Authorization: token } })
  assert.equal(r.status, 200)
  const body = await r.json()
  assert.ok(body.url.startsWith('http'), `względny url: ${body.url}`)
  assert.ok(body.url.includes(tokenA))
  assert.ok(body.url.endsWith(`/api/ordynariat/ical/${tokenA}/feed.ics`))
})

// #254: token feedu nie wychodzi przez REST kolekcji `pilgrimages`, także do
// uczestnika tej pielgrzymki ani konta demo; wydaje go tylko /ical/link (auth).
async function userToken(patch) {
  const headers = { Authorization: token, 'Content-Type': 'application/json' }
  const c = await fetch(`${base}/api/collections/users/records`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      email: `ical-${uid()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
      password: 'haslo-testowe-12345',
      passwordConfirm: 'haslo-testowe-12345',
      verified: true,
      role: 'user',
    }),
  })
  const created = await c.json()
  assert.equal(c.status, 200, JSON.stringify(created))
  const p = await fetch(`${base}/api/collections/users/records/${created.id}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(patch),
  })
  assert.equal(p.status, 200, await p.text())
  const imp = await fetch(`${base}/api/collections/users/impersonate/${created.id}`, {
    method: 'POST',
    headers,
  })
  assert.equal(imp.status, 200)
  return (await imp.json()).token
}

test('token (f) NEGATYWNY: anonim nie dostaje ical_token z listingu ani widoku', async () => {
  const list = await fetch(`${base}/api/collections/pilgrimages/records?perPage=200`)
  const listText = await list.text()
  assert.ok(!listText.includes('ical_token'), 'anonimowy listing ujawnia ical_token')
  assert.ok(!listText.includes(tokenA))
  const view = await fetch(`${base}/api/collections/pilgrimages/records/${pgA.id}`)
  assert.ok(!(await view.text()).includes(tokenA))
})

test('token (g) NEGATYWNY: uczestnik i konto demo nie dostają ical_token z REST', async () => {
  for (const patch of [{ assigned_pilgrimage: pgA.id }, { demo_all_pilgrimages: true }]) {
    const t = await userToken(patch)
    const view = await fetch(`${base}/api/collections/pilgrimages/records/${pgA.id}`, {
      headers: { Authorization: t },
    })
    assert.equal(view.status, 200, JSON.stringify(patch))
    const body = await view.json()
    assert.equal(body.id, pgA.id)
    assert.equal(body.ical_token, undefined, `ical_token widoczny dla ${JSON.stringify(patch)}`)
    const list = await fetch(`${base}/api/collections/pilgrimages/records?perPage=200`, {
      headers: { Authorization: t },
    })
    assert.ok(!(await list.text()).includes(tokenA), `listing ujawnia token dla ${JSON.stringify(patch)}`)
  }
})

test('link (h): uczestnik pielgrzymki dostaje adres feedu przez /ical/link', async () => {
  const t = await userToken({ assigned_pilgrimage: pgA.id })
  const r = await fetch(`${base}/api/ordynariat/ical/link/${pgA.id}`, { headers: { Authorization: t } })
  assert.equal(r.status, 200)
  const body = await r.json()
  assert.ok(body.url.endsWith(`/api/ordynariat/ical/${tokenA}/feed.ics`))
  const feed = await fetch(body.url.replace(/^https?:\/\/[^/]+/, base))
  assert.equal(feed.status, 200)
})
