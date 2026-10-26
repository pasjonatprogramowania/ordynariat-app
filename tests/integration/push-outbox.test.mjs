// C-03 (ADR-0012): hook dopisuje wiersz do `push_outbox` przy zmianie
// wydarzenia w opublikowanej pielgrzymce; draft nie generuje wierszy;
// tresc bez danych osobowych.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8100,
  env: { OTP_COOLDOWN_SECONDS: '0' },
})
after(() => cleanup())

async function api(method, path, token, body) {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: token } : {}),
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let data = null
  try {
    data = await r.json()
  } catch {
    // brak ciała (np. 204)
  }
  return { status: r.status, body: data }
}

let su
async function setup() {
  if (su) return
  su = await superToken(base)
}

async function makeDay(pgId, extra = {}) {
  const r = await api('POST', '/api/collections/plan_days/records', su, {
    pilgrimage: pgId,
    date: '2026-08-15 06:00:00.000Z',
    day_number: 1,
    is_published: true,
    ...extra,
  })
  assert.equal(r.status, 200, `makeDay: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body
}

async function makeEvent(pgId, dayId, extra = {}) {
  const r = await api('POST', '/api/collections/events/records', su, {
    pilgrimage: pgId,
    day: dayId,
    slug: `e-${uid()}`,
    title: 'Msza poranna',
    type: 'mass',
    starts_at: '2026-08-15 08:00:00.000Z',
    place_name: 'Kaplica',
    ...extra,
  })
  assert.equal(r.status, 200, `makeEvent: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body
}

async function outboxCount() {
  const r = await api('GET', '/api/collections/push_outbox/records?perPage=200', su)
  assert.equal(r.status, 200)
  return r.body.items
}

test('PATCH starts_at w published tworzy wiersz Zmiana planu (C-03)', async () => {
  await setup()
  const pg = await makePilgrimageApi(base, su)
  const day = await makeDay(pg.id)
  const ev = await makeEvent(pg.id, day.id)
  const before = await outboxCount()
  const patched = await api('PATCH', `/api/collections/events/records/${ev.id}`, su, {
    starts_at: '2026-08-15 09:30:00.000Z',
  })
  assert.equal(patched.status, 200, `PATCH: ${patched.status} ${JSON.stringify(patched.body)}`)
  const after = await outboxCount()
  assert.equal(after.length, before.length + 1, 'brak nowego wiersza w push_outbox')
  const row = after.find((i) => !before.some((b) => b.id === i.id))
  assert.equal(row.title, 'Zmiana planu')
  assert.equal(row.pilgrimage, pg.id)
  assert.equal(row.event, ev.id)
  assert.ok(String(row.url).startsWith('/plan/'), `url nie zaczyna się od /plan/: ${row.url}`)
  assert.ok(String(row.body).includes('Msza poranna'), 'body bez tytułu wydarzenia')
})

test('NEGATYWNY: zmiana wydarzenia w draft nie tworzy wiersza (C-03)', async () => {
  await setup()
  const pg = await makePilgrimageApi(base, su, { status: 'draft', enrollment_open: false })
  const day = await makeDay(pg.id)
  const ev = await makeEvent(pg.id, day.id)
  const before = await outboxCount()
  const patched = await api('PATCH', `/api/collections/events/records/${ev.id}`, su, {
    starts_at: '2026-08-15 10:00:00.000Z',
  })
  assert.equal(patched.status, 200)
  const after = await outboxCount()
  assert.equal(after.length, before.length, 'draft nie może generować wierszy push_outbox')
})

test('NEGATYWNY: body/title bez e-maila i telefonu (C-03)', async () => {
  await setup()
  const pg = await makePilgrimageApi(base, su)
  const day = await makeDay(pg.id)
  const ev = await makeEvent(pg.id, day.id, { title: 'Kontakt jan@example.com 600100200' })
  const before = await outboxCount()
  const patched = await api('PATCH', `/api/collections/events/records/${ev.id}`, su, {
    place_name: 'Nowa kaplica',
  })
  assert.equal(patched.status, 200)
  const after = await outboxCount()
  const rows = after.filter((i) => !before.some((b) => b.id === i.id))
  assert.ok(rows.length >= 1, 'oczekiwano wiersza po zmianie miejsca')
  for (const row of rows) {
    const text = `${row.title} ${row.body}`
    assert.ok(!/[^\s@]+@[^\s@]+\.[^\s@]+/.test(text), `e-mail w powiadomieniu: ${text}`)
    assert.ok(!/\d{9}/.test(text), `telefon w powiadomieniu: ${text}`)
  }
})
