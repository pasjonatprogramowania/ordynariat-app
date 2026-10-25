// C-02: testy trasy pojedynczego wydarzenia .ics (kontener PB).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, makePilgrimageApi, uid } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({ port: 8098, env: { APP_ENV: 'test' } })
after(() => cleanup())

const token = await superToken(base)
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

const tokenP = tok()
const pgP = await makePilgrimageApi(base, token, { ical_token: tokenP })
const dayP = await postRecord('plan_days', {
  pilgrimage: pgP.id,
  date: '2027-08-15 06:00:00.000Z',
  day_number: 1,
  is_published: true,
})
const evP = await postRecord('events', {
  pilgrimage: pgP.id,
  day: dayP.id,
  slug: `ev-${uid()}`,
  title: 'Msza polowa Gama',
  type: 'mass',
  starts_at: '2027-08-15 04:00:00.000Z',
  ends_at: '2027-08-15 05:00:00.000Z',
})

const tokenQ = tok()
const pgQ = await makePilgrimageApi(base, token, { ical_token: tokenQ })
const dayQ = await postRecord('plan_days', {
  pilgrimage: pgQ.id,
  date: '2027-08-15 06:00:00.000Z',
  day_number: 1,
  is_published: true,
})
const evQ = await postRecord('events', {
  pilgrimage: pgQ.id,
  day: dayQ.id,
  slug: `ev-${uid()}`,
  title: 'Obiad Delta',
  type: 'meal',
  starts_at: '2027-08-15 12:00:00.000Z',
})

test('event (a): 200 text/calendar, dokładnie jeden VEVENT, attachment', async () => {
  const r = await fetch(`${base}/api/ordynariat/ical/${tokenP}/event/${evP.id}.ics`)
  assert.equal(r.status, 200)
  assert.ok(String(r.headers.get('content-type')).startsWith('text/calendar'))
  assert.ok(String(r.headers.get('content-disposition')).startsWith('attachment;'))
  const body = await r.text()
  assert.equal(body.split('BEGIN:VEVENT').length - 1, 1)
  assert.ok(body.includes(`UID:${evP.id}@ordynariat.example.org`))
  assert.ok(body.includes('DTSTART:20270815T040000Z'))
  assert.ok(String(r.headers.get('cache-control')).includes('max-age=300'))
})

test('event (b) NEGATYWNY: event z innej pielgrzymki → 404 bez VEVENT', async () => {
  const r = await fetch(`${base}/api/ordynariat/ical/${tokenP}/event/${evQ.id}.ics`)
  assert.equal(r.status, 404)
  assert.ok(!(await r.text()).includes('BEGIN:VEVENT'))
})

test('event (c) NEGATYWNY: nieistniejący eventId → 404 i puste ciało', async () => {
  const r = await fetch(`${base}/api/ordynariat/ical/${tokenP}/event/000000000000001.ics`)
  assert.equal(r.status, 404)
  assert.equal(await r.text(), '')
})
