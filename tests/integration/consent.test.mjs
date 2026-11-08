import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, makePilgrimageApi } from './_auth.mjs'

const VERSION = '2026-10-11-v1'
const { base, cleanup } = await ensureTestServer({
  port: 8092,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1026',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    OTP_MAX_PER_HOUR: '1000',
    PB_RATE_OTP_PER_HOUR: '1000',
    PB_RATE_AUTH_OTP_PER_HOUR: '1000',
    CONSENT_VERSION: VERSION,
    CONSENT_IP_PEPPER: 'test-pepper',
  },
})
after(() => cleanup())
const sink = await startSink(1026)
after(() => sink.stop())

const uid = () =>
  `${Date.now().toString(36)}${process.pid.toString(36)}${Math.random().toString(36).slice(2, 6)}`

async function createParticipant(token, body) {
  const response = await fetch(`${base}/api/collections/participants/records`, {
    method: 'POST',
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  let parsed = null
  try {
    parsed = await response.json()
  } catch {
    parsed = null
  }
  return { status: response.status, body: parsed }
}

test('R-02: zapis bez consent_processing → 400 i brak rekordu', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin)
  const email = `consent-a-${uid()}@example.com`
  const { user, token } = await loginAs(base, email)
  const result = await createParticipant(token, {
    pilgrimage: pilgrimage.id,
    user: user.id,
    first_name: 'Jan',
    last_name: 'Testowy',
    email,
    phone: '500100100',
    consent_processing: false,
    consent_version: VERSION,
  })
  assert.equal(result.status, 400)
  const list = await fetch(
    `${base}/api/collections/participants/records?filter=${encodeURIComponent(`user='${user.id}'`)}`,
    { headers: { Authorization: admin } },
  )
  assert.equal((await list.json()).totalItems, 0)
})

test('R-02: health_notes bez consent_health → 400, ze zgodą → 200', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin)
  const email = `consent-h-${uid()}@example.com`
  const { user, token } = await loginAs(base, email)
  const baseBody = {
    pilgrimage: pilgrimage.id,
    user: user.id,
    first_name: 'Jan',
    last_name: 'Testowy',
    email,
    phone: '500100100',
    military_unit: '1 Brygada Pancerna',
    rank: 'kapral',
    position: 'dowódca drużyny',
    health_notes: 'Alergia na penicylinę',
    consent_processing: true,
    consent_image: true,
    consent_version: VERSION,
  }
  const denied = await createParticipant(token, { ...baseBody, consent_health: false })
  assert.equal(denied.status, 400)
  assert.match(JSON.stringify(denied.body), /zdrowi|health/i)

  const accepted = await createParticipant(token, { ...baseBody, consent_health: true })
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body))
  assert.equal(accepted.body.consent_version, VERSION)
  assert.match(String(accepted.body.consent_at), /Z$/)
  assert.match(String(accepted.body.consent_ip_hash), /^[a-f0-9]{64}$/)
  assert.notEqual(accepted.body.consent_ip_hash, '127.0.0.1')
  assert.equal(JSON.stringify(accepted.body).includes('127.0.0.1'), false)
})

test('R-02: nieaktualna wersja klauzuli → 400', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin)
  const email = `consent-v-${uid()}@example.com`
  const { user, token } = await loginAs(base, email)
  const result = await createParticipant(token, {
    pilgrimage: pilgrimage.id,
    user: user.id,
    first_name: 'Jan',
    last_name: 'Testowy',
    email,
    phone: '500100100',
    consent_processing: true,
    consent_version: '2020-01-01-v1',
  })
  assert.equal(result.status, 400)
})

test('R-02: wycofanie zgody działa z konta bez organizatora', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin)
  const email = `consent-w-${uid()}@example.com`
  const { user, token } = await loginAs(base, email)
  const created = await createParticipant(token, {
    pilgrimage: pilgrimage.id,
    user: user.id,
    first_name: 'Jan',
    last_name: 'Testowy',
    email,
    phone: '500100100',
    military_unit: '1 Brygada Pancerna',
    rank: 'kapral',
    position: 'dowódca drużyny',
    consent_processing: true,
    consent_image: true,
    consent_version: VERSION,
  })
  assert.equal(created.status, 200)
  const withdraw = await fetch(`${base}/api/ordynariat/consent/withdraw`, {
    method: 'POST',
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'processing', participantId: created.body.id }),
  })
  assert.equal(withdraw.status, 200)
  assert.equal((await withdraw.json()).suggestAccountDeletion, true)
  const view = await fetch(`${base}/api/collections/participants/records/${created.body.id}`, {
    headers: { Authorization: admin },
  })
  assert.equal((await view.json()).consent_processing, false)
})
