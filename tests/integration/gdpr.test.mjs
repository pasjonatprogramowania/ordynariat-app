import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8094,
  env: {
    APP_ENV: 'test',
    OTP_TEST_ENDPOINT_ENABLED: 'true',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1028',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    OTP_MAX_PER_HOUR: '1000',
    PB_RATE_OTP_PER_HOUR: '1000',
    PB_RATE_AUTH_OTP_PER_HOUR: '1000',
    CONSENT_VERSION: '2026-10-11-v1',
  },
})
after(() => cleanup())
const sink = await startSink(1028)
after(() => sink.stop())

const uid = () =>
  `${Date.now().toString(36)}${process.pid.toString(36)}${Math.random().toString(36).slice(2, 6)}`

async function api(path, token, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: token } : {}),
      ...(options.headers || {}),
    },
  })
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null }
}

async function createParticipant(token, pilgrimageId, userId, email, firstName) {
  const result = await api('/api/collections/participants/records', token, {
    method: 'POST',
    body: JSON.stringify({
      pilgrimage: pilgrimageId,
      user: userId,
      first_name: firstName,
      last_name: 'Testowy',
      email,
      phone: '500100100',
      military_unit: '1 Brygada Pancerna',
      rank: 'kapral',
      position: 'dowódca drużyny',
      status: 'confirmed',
      consent_processing: true,
      consent_image: true,
      consent_version: '2026-10-11-v1',
    }),
  })
  assert.equal(result.status, 200, JSON.stringify(result.body))
  return result.body
}

test('R-04: eksport zawiera tylko dane właściciela', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin)
  const tag = uid()
  const emailA = `gdpr-a-${tag}@example.com`
  const emailB = `gdpr-b-${tag}@example.com`
  const a = await loginAs(base, emailA)
  const b = await loginAs(base, emailB)
  await createParticipant(a.token, pilgrimage.id, a.user.id, emailA, 'Ala')
  await createParticipant(b.token, pilgrimage.id, b.user.id, emailB, 'Bogdan')

  const exported = await api('/api/ordynariat/gdpr/export', a.token)
  assert.equal(exported.status, 200, JSON.stringify(exported.body))
  assert.equal(exported.body.formatVersion, 1)
  assert.equal(exported.body.subject, 'user')
  assert.match(String(exported.body.exportedAt), /Z$/)
  assert.equal(JSON.stringify(exported.body).includes(emailB), false)
  assert.equal(JSON.stringify(exported.body).includes('token'), false)
  assert.equal(exported.body.participants.length, 1)
  assert.equal(exported.body.participants[0].email, emailA)

  const requests = await api('/api/collections/data_requests/records?perPage=50', admin)
  assert.equal(requests.status, 200)
  assert.ok(requests.body.items.some((row) => row.kind === 'export' && row.user === a.user.id))
})

test('R-04: usunięcie wymaga dwóch kroków i nie dotyczy innego użytkownika', async () => {
  const admin = await superToken(base)
  const tag = uid()
  const emailA = `gdpr-del-a-${tag}@example.com`
  const emailB = `gdpr-del-b-${tag}@example.com`
  const a = await loginAs(base, emailA)
  const b = await loginAs(base, emailB)
  const pilgrimage = await makePilgrimageApi(base, admin)
  const participantA = await createParticipant(a.token, pilgrimage.id, a.user.id, emailA, 'Ala')
  void (await createParticipant(b.token, pilgrimage.id, b.user.id, emailB, 'Bogdan'))

  // A nie może zażądać usunięcia konta B.
  const foreign = await api('/api/ordynariat/gdpr/deletion-request', a.token, {
    method: 'POST',
    body: JSON.stringify({ email: emailB, confirmText: emailB }),
  })
  assert.equal(foreign.status, 400)

  const mismatch = await api('/api/ordynariat/gdpr/deletion-request', a.token, {
    method: 'POST',
    body: JSON.stringify({ email: emailA, confirmText: 'inne' }),
  })
  assert.equal(mismatch.status, 400)

  const requested = await api('/api/ordynariat/gdpr/deletion-request', a.token, {
    method: 'POST',
    body: JSON.stringify({ email: emailA, confirmText: emailA }),
  })
  assert.equal(requested.status, 200, JSON.stringify(requested.body))
  assert.ok(requested.body.token)

  // Po samym kroku 1 konto i rekord nadal istnieją.
  const stillUser = await api(`/api/collections/users/records/${a.user.id}`, admin)
  assert.equal(stillUser.status, 200)
  const stillParticipant = await api(`/api/collections/participants/records/${participantA.id}`, admin)
  assert.equal(stillParticipant.status, 200)

  const wrong = await api('/api/ordynariat/gdpr/deletion-confirm', a.token, {
    method: 'POST',
    body: JSON.stringify({ token: requested.body.token, otpCode: '000000' }),
  })
  assert.equal(wrong.status, 400)

  const codeResponse = await api(
    `/api/ordynariat/test/last-deletion-code?token=${encodeURIComponent(requested.body.token)}`,
    '',
  )
  assert.equal(codeResponse.status, 200)
  assert.match(codeResponse.body.code, /^\d{6}$/)

  const confirmed = await api('/api/ordynariat/gdpr/deletion-confirm', a.token, {
    method: 'POST',
    body: JSON.stringify({ token: requested.body.token, otpCode: codeResponse.body.code }),
  })
  assert.equal(confirmed.status, 204)

  const goneUser = await api(`/api/collections/users/records/${a.user.id}`, admin)
  assert.equal(goneUser.status, 404)
  const goneParticipant = await api(`/api/collections/participants/records/${participantA.id}`, admin)
  assert.equal(goneParticipant.status, 404)
  const otherUser = await api(`/api/collections/users/records/${b.user.id}`, admin)
  assert.equal(otherUser.status, 200)

  const logs = await api('/api/collections/access_logs/records?perPage=100', admin)
  assert.ok(logs.body.items.some((row) => row.action === 'export_own_data'))
  assert.ok(logs.body.items.some((row) => row.action === 'delete_data'))

  const requests = await api('/api/collections/data_requests/records?perPage=100', admin)
  assert.ok(requests.body.items.some((row) => row.kind === 'erasure' && row.status === 'done'))
})

test('R-04: wniosek o inne prawo ma termin 30 dni', async () => {
  const email = `gdpr-right-${uid()}@example.com`
  const user = await loginAs(base, email)
  const response = await api('/api/ordynariat/gdpr/request', user.token, {
    method: 'POST',
    body: JSON.stringify({ kind: 'restriction', notes: 'proszę o ograniczenie' }),
  })
  assert.equal(response.status, 200, JSON.stringify(response.body))
  const due = Date.parse(response.body.dueAt)
  const days = (due - Date.now()) / (24 * 60 * 60 * 1000)
  assert.ok(days > 29 && days <= 31, `termin ${days} dni`)
})
