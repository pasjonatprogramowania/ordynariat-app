// Reguła 6: organizator będący też uczestnikiem może dodać zapis bez konta.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8264,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1064',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
  },
})
after(() => cleanup())
const sink = await startSink(1064)
after(() => sink.stop())

const json = (token) => ({ ...(token ? { Authorization: token } : {}), 'Content-Type': 'application/json' })

async function postParticipant(body, token) {
  const r = await fetch(`${base}/api/collections/participants/records`, {
    method: 'POST',
    headers: json(token),
    body: JSON.stringify(body),
  })
  let data = null
  try {
    data = await r.json()
  } catch {
    // brak ciała
  }
  return { status: r.status, body: data }
}

const pilgrimPayload = (pgId, extra = {}) => ({
  pilgrimage: pgId,
  first_name: 'Jan',
  last_name: 'Kowalski',
  email: `reg-${uid()}@example.com`,
  phone: '600100200',
  military_unit: '1 Brygada Pancerna',
  rank: 'kapral',
  position: 'dowódca drużyny',
  consent_processing: true,
  consent_image: true,
  consent_version: '2026-12-14-v2',
  ...extra,
})

let su
let pg
let adminSession
async function setup() {
  if (adminSession) return
  su = await superToken(base)
  pg = await makePilgrimageApi(base, su)
  const email = `org-${uid()}@example.com`
  const created = await fetch(`${base}/api/collections/users/records`, {
    method: 'POST',
    headers: json(su),
    body: JSON.stringify({ email, role: 'admin', assigned_pilgrimage: pg.id }),
  })
  assert.equal(created.status, 200, JSON.stringify(await created.clone().text()))
  adminSession = await loginAs(base, email)
}

test('organizator zapisany na pielgrzymkę tworzy zapis bez konta → 200 i potwierdza → 200', async () => {
  await setup()
  const self = await postParticipant(
    pilgrimPayload(pg.id, { user: adminSession.user.id }),
    adminSession.token,
  )
  assert.equal(self.status, 200, JSON.stringify(self.body))
  const anon = await postParticipant(pilgrimPayload(pg.id), adminSession.token)
  assert.equal(anon.status, 200, JSON.stringify(anon.body))
  const confirmed = await fetch(`${base}/api/collections/participants/records/${anon.body.id}`, {
    method: 'PATCH',
    headers: json(adminSession.token),
    body: JSON.stringify({ status: 'confirmed' }),
  })
  assert.equal(confirmed.status, 200)
})

test('pielgrzym nie zapisuje się drugi raz na tę samą pielgrzymkę → 400', async () => {
  const pilgrim = await loginAs(base, `pil-${uid()}@example.com`)
  const first = await postParticipant(pilgrimPayload(pg.id, { user: pilgrim.user.id }), pilgrim.token)
  assert.equal(first.status, 200, JSON.stringify(first.body))
  const dup = await postParticipant(pilgrimPayload(pg.id, { user: pilgrim.user.id }), pilgrim.token)
  assert.equal(dup.status, 400)
})

test('organizator nie tworzy drugiego zapisu dla tego samego konta → 400', async () => {
  await setup()
  const dup = await postParticipant(pilgrimPayload(pg.id, { user: adminSession.user.id }), adminSession.token)
  assert.equal(dup.status, 400)
})
