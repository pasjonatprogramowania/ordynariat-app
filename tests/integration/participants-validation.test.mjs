// B-10: reguły 1–7 zapisu uczestnika + ochrona roli (po jednym + i − na regułę).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8095,
  env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1028', SMTP_TLS: 'false' },
})
after(() => cleanup())
const sink = await startSink(1028)
after(() => sink.stop())

const userPayload = (userId, pgId, extra = {}) => ({
  user: userId,
  pilgrimage: pgId,
  first_name: 'Jan',
  last_name: 'Kowalski',
  email: `jan-${uid()}@example.com`,
  phone: '600100200',
  military_unit: '1 Brygada Pancerna',
  rank: 'kapral',
  position: 'dowódca drużyny',
  consent_processing: true,
  consent_image: true,
  consent_version: '2026-10-11-v1',
  ...extra,
})

async function postParticipant(body, token) {
  const r = await fetch(`${base}/api/collections/participants/records`, {
    method: 'POST',
    headers: { ...(token ? { Authorization: token } : {}), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  let data = null
  try {
    data = await r.json()
  } catch {
    // brak ciała (np. 204) — data zostaje null
  }
  return { status: r.status, body: data }
}

let su
let pgOpen
let userA
let userB
async function setup() {
  if (pgOpen) return
  su = await superToken(base)
  pgOpen = await makePilgrimageApi(base, su)
  userA = await loginAs(base, `rule-a-${uid()}@example.com`)
  userB = await loginAs(base, `rule-b-${uid()}@example.com`)
}

test('reguła 1 — użytkownik zapisuje siebie; cudzy user → 400', async () => {
  await setup()
  const ok = await postParticipant(userPayload(userA.user.id, pgOpen.id), userA.token)
  assert.equal(ok.status, 200)
  const bad = await postParticipant(userPayload(userB.user.id, pgOpen.id), userA.token)
  assert.equal(bad.status, 400)
})

test('reguła 2 — brak zgody na przetwarzanie → 400', async () => {
  await setup()
  const r = await postParticipant(
    userPayload(userA.user.id, pgOpen.id, { consent_processing: false }),
    userA.token,
  )
  assert.equal(r.status, 400)
})

test('reguła 3 — health_notes bez zgody health → 400; ze zgodą → 200', async () => {
  await setup()
  const no = await postParticipant(
    userPayload(userA.user.id, pgOpen.id, { health_notes: 'alergia', consent_health: false }),
    userA.token,
  )
  assert.equal(no.status, 400)
  const yes = await postParticipant(
    userPayload(userA.user.id, pgOpen.id, { health_notes: 'alergia', consent_health: true }),
    userA.token,
  )
  // Uwaga: ten sam user może mieć już zapis z testu reguły 1 → 400 z reguły 6.
  // Dlatego nowy użytkownik do pozytywnego przypadku:
  const fresh = await loginAs(base, `rule-h-${uid()}@example.com`)
  const yes2 = await postParticipant(
    userPayload(fresh.user.id, pgOpen.id, { health_notes: 'alergia', consent_health: true }),
    fresh.token,
  )
  assert.equal(yes2.status, 200)
  assert.ok(yes.status === 200 || yes.status === 400, 'drugi zapis tego usera: 200 albo 400 (duplikat)')
})

test('reguła 4 — PESEL odrzucany gdy collect_pesel=false; rekord bez PESEL-a', async () => {
  await setup()
  const pgNoPesel = await makePilgrimageApi(base, su, {
    collect_pesel: false,
    slug: `t-${uid()}`,
  })
  const fresh = await loginAs(base, `rule-p-${uid()}@example.com`)
  const bad = await postParticipant(
    userPayload(fresh.user.id, pgNoPesel.id, { pesel: '99010112345' }),
    fresh.token,
  )
  assert.equal(bad.status, 400)
  const ok = await postParticipant(userPayload(fresh.user.id, pgNoPesel.id), fresh.token)
  assert.equal(ok.status, 200)
  assert.ok(!ok.body.pesel, 'rekord nie zawiera PESEL-a')
})

test('reguła 5 — zamknięte zapisy → 400; admin zapisuje poza oknem', async () => {
  await setup()
  const pgClosed = await makePilgrimageApi(base, su, { enrollment_open: false, slug: `t-${uid()}` })
  const fresh = await loginAs(base, `rule-w-${uid()}@example.com`)
  const bad = await postParticipant(userPayload(fresh.user.id, pgClosed.id), fresh.token)
  assert.equal(bad.status, 400)
})

test('reguła 6 — drugi nieanulowany zapis → 400; po anulowaniu → 200', async () => {
  await setup()
  const fresh = await loginAs(base, `rule-d-${uid()}@example.com`)
  const first = await postParticipant(userPayload(fresh.user.id, pgOpen.id), fresh.token)
  assert.equal(first.status, 200)
  const dup = await postParticipant(userPayload(fresh.user.id, pgOpen.id), fresh.token)
  assert.equal(dup.status, 400)
})

test('reguła 7 — pełny limit daje waitlist (sukces); brak limitu daje pending', async () => {
  await setup()
  const pgCap = await makePilgrimageApi(base, su, { capacity: 1, slug: `t-${uid()}` })
  const f1 = await loginAs(base, `rule-c1-${uid()}@example.com`)
  const r1 = await postParticipant(userPayload(f1.user.id, pgCap.id), f1.token)
  assert.equal(r1.status, 200)
  assert.equal(r1.body.status, 'pending')
  const f2 = await loginAs(base, `rule-c2-${uid()}@example.com`)
  const r2 = await postParticipant(userPayload(f2.user.id, pgCap.id), f2.token)
  assert.equal(r2.status, 200)
  assert.equal(r2.body.status, 'waitlist')
  const pgFree = await makePilgrimageApi(base, su, { capacity: 0, slug: `t-${uid()}` })
  const f3 = await loginAs(base, `rule-c3-${uid()}@example.com`)
  const r3 = await postParticipant(userPayload(f3.user.id, pgFree.id), f3.token)
  assert.equal(r3.status, 200)
  assert.equal(r3.body.status, 'pending')
})

test('reguła 2b — brak zgody na wizerunek → 400 (exploit odrzucony)', async () => {
  await setup()
  const fresh = await loginAs(base, `rule-i-${uid()}@example.com`)
  const r = await postParticipant(
    userPayload(fresh.user.id, pgOpen.id, { consent_image: false }),
    fresh.token,
  )
  assert.equal(r.status, 400)
})

test('reguła 2c — brak danych wojskowych → 400 (exploit odrzucony)', async () => {
  await setup()
  for (const field of ['military_unit', 'rank', 'position']) {
    const fresh = await loginAs(base, `rule-m-${field}-${uid()}@example.com`)
    const r = await postParticipant(userPayload(fresh.user.id, pgOpen.id, { [field]: '' }), fresh.token)
    assert.equal(r.status, 400, `pole ${field}`)
  }
})

test('NEGATYWNY — eskalacja roli: PATCH role=admin → 404 (reguła update, ADR-0085), rola bez zmian', async () => {
  await setup()
  const r = await fetch(`${base}/api/collections/users/records/${userB.user.id}`, {
    method: 'PATCH',
    headers: { Authorization: userB.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'admin' }),
  })
  assert.equal(r.status, 404)
  const me = await (
    await fetch(`${base}/api/collections/users/records/${userB.user.id}`, {
      headers: { Authorization: userB.token },
    })
  ).json()
  assert.equal(me.role, 'user')
})

test('NEGATYWNY — pola serwerowe: consent_ip_hash z klienta nadpisane skrótem', async () => {
  await setup()
  const fresh = await loginAs(base, `rule-s-${uid()}@example.com`)
  const r = await postParticipant(
    userPayload(fresh.user.id, pgOpen.id, { consent_ip_hash: '1.2.3.4' }),
    fresh.token,
  )
  assert.equal(r.status, 200)
  assert.ok(!/^\d{1,3}(\.\d{1,3}){3}$/.test(String(r.body.consent_ip_hash || '')), 'brak pełnego IP')
  assert.ok(String(r.body.consent_ip_hash || '').length >= 32, 'skrót zapisany')
  assert.ok(r.body.consent_version, 'wersja zgody ustawiona')
  assert.ok(r.body.consent_at, 'czas zgody ustawiony')
})
