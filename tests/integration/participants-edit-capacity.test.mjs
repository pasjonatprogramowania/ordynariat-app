// Reguła 7: edycja istniejącego zapisu na pełnej pielgrzymce nie może zmieniać statusu.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8263,
  env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1063', SMTP_TLS: 'false' },
})
after(() => cleanup())
const sink = await startSink(1063)
after(() => sink.stop())

const jsonHeaders = (token) => ({ Authorization: token, 'Content-Type': 'application/json' })

async function post(token, collection, body) {
  const r = await fetch(`${base}/api/collections/${collection}/records`, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify(body),
  })
  return { status: r.status, body: await r.json().catch(() => null) }
}

async function patch(token, collection, id, body) {
  const r = await fetch(`${base}/api/collections/${collection}/records/${id}`, {
    method: 'PATCH',
    headers: jsonHeaders(token),
    body: JSON.stringify(body),
  })
  return { status: r.status, body: await r.json().catch(() => null) }
}

const participantPayload = (pgId, status, extra = {}) => ({
  pilgrimage: pgId,
  first_name: 'Jan',
  last_name: 'Kowalski',
  email: `cap-${uid()}@example.com`,
  phone: '600100200',
  status,
  consent_processing: true,
  ...extra,
})

async function makeAdmin(pgId) {
  const email = `cap-adm-${uid()}@example.com`
  const created = await post(su, 'users', {
    email,
    role: 'admin',
    assigned_pilgrimage: pgId,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  assert.equal(created.status, 200)
  const admin = await loginAs(base, email)
  assert.equal(admin.user.role, 'admin')
  return admin
}

let su
test('edycja zapisu na pełnej pielgrzymce nie przenosi pending na waitlist', async () => {
  su = await superToken(base)
  const pg = await makePilgrimageApi(base, su, { capacity: 2, slug: `t-${uid()}` })
  const admin = await makeAdmin(pg.id)
  const p1 = (await post(su, 'participants', participantPayload(pg.id, 'pending'))).body
  const p2 = (await post(su, 'participants', participantPayload(pg.id, 'pending'))).body
  const p3 = (await post(su, 'participants', participantPayload(pg.id, 'waitlist'))).body
  assert.ok(p1?.id && p2?.id && p3?.id, 'zapisy utworzone')
  assert.equal(p1.status, 'pending')
  const r = await patch(admin.token, 'participants', p1.id, { phone: '600999888' })
  assert.equal(r.status, 200)
  assert.equal(r.body.status, 'pending')
})

test('czwarty zapis na pełnej pielgrzymce nadal trafia na waitlist', async () => {
  su = await superToken(base)
  const pg = await makePilgrimageApi(base, su, { capacity: 2, slug: `t-${uid()}` })
  await post(su, 'participants', participantPayload(pg.id, 'pending'))
  await post(su, 'participants', participantPayload(pg.id, 'pending'))
  const fresh = await loginAs(base, `cap-u-${uid()}@example.com`)
  const r = await post(
    fresh.token,
    'participants',
    participantPayload(pg.id, 'pending', {
      user: fresh.user.id,
      military_unit: '1 Brygada Pancerna',
      rank: 'kapral',
      position: 'dowódca drużyny',
      consent_image: true,
      consent_version: '2026-12-14-v2',
    }),
  )
  assert.equal(r.status, 200)
  assert.equal(r.body.status, 'waitlist')
})

test('anulowany zapis przywrócony na pełną pielgrzymkę trafia na waitlist', async () => {
  su = await superToken(base)
  const pg = await makePilgrimageApi(base, su, { capacity: 2, slug: `t-${uid()}` })
  const admin = await makeAdmin(pg.id)
  await post(su, 'participants', participantPayload(pg.id, 'pending'))
  await post(su, 'participants', participantPayload(pg.id, 'pending'))
  const cancelled = (await post(su, 'participants', participantPayload(pg.id, 'cancelled'))).body
  assert.equal(cancelled.status, 'cancelled')
  const r = await patch(admin.token, 'participants', cancelled.id, { status: 'pending' })
  assert.equal(r.status, 200)
  assert.equal(r.body.status, 'waitlist')
})
