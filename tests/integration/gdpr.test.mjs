// ADR-0085 (#495): wyłączenie samoobsługowej edycji danych, eksportu i usuwania konta.
// Wszystkie usunięte endpointy `/api/ordynariat/gdpr/*` zwracają 404, zwykły użytkownik
// ani opiekun nie edytują rekordów `users` / `participants`, a edycję i usunięcie konta
// może wykonać wyłącznie administrator pielgrzymki.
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
    CONSENT_VERSION: '2026-12-14-v2',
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
      consent_version: '2026-12-14-v2',
    }),
  })
  assert.equal(result.status, 200, JSON.stringify(result.body))
  return result.body
}

test('ADR-0085: usunięte samoobsługowe endpointy RODO zwracają 404', async () => {
  const email = `gdpr-removed-${uid()}@example.com`
  const user = await loginAs(base, email)

  const exp = await api('/api/ordynariat/gdpr/export', user.token)
  assert.equal(exp.status, 404)

  const delReq = await api('/api/ordynariat/gdpr/deletion-request', user.token, {
    method: 'POST',
    body: JSON.stringify({ email, confirmText: email }),
  })
  assert.equal(delReq.status, 404)

  const delConfirm = await api('/api/ordynariat/gdpr/deletion-confirm', user.token, {
    method: 'POST',
    body: JSON.stringify({ token: 'tok', otpCode: 'atrapa-kodu' }),
  })
  assert.equal(delConfirm.status, 404)

  const reqOther = await api('/api/ordynariat/gdpr/request', user.token, {
    method: 'POST',
    body: JSON.stringify({ kind: 'restriction', notes: 'test' }),
  })
  assert.equal(reqOther.status, 404)

  const testCode = await api('/api/ordynariat/test/last-deletion-code?token=cokolwiek', '')
  assert.equal(testCode.status, 404)
})

test('ADR-0085: edycja własnych danych i usunięcie konta tylko przez administratora', async () => {
  const su = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, su)
  const tag = uid()
  const pilgrim = await loginAs(base, `pilgrim-${tag}@example.com`)
  const guardian = await loginAs(base, `guardian-${tag}@example.com`)
  const admin = await loginAs(base, `admin-${tag}@example.com`)

  await api(`/api/collections/users/records/${guardian.user.id}`, su, {
    method: 'PATCH',
    body: JSON.stringify({ role: 'opiekun', assigned_pilgrimage: pilgrimage.id }),
  })
  await api(`/api/collections/users/records/${admin.user.id}`, su, {
    method: 'PATCH',
    body: JSON.stringify({ role: 'admin', assigned_pilgrimage: pilgrimage.id }),
  })
  const participant = await createParticipant(
    pilgrim.token,
    pilgrimage.id,
    pilgrim.user.id,
    pilgrim.user.email,
    'Jan',
  )

  // Zwykły użytkownik i opiekun nie mogą edytować profilu ani rekordów users/participants.
  const pilgrimProfile = await api('/api/ordynariat/profile', pilgrim.token, {
    method: 'POST',
    body: JSON.stringify({ name: 'Próba Pielgrzyma', phone: '600100200' }),
  })
  assert.equal(pilgrimProfile.status, 403)

  const guardianProfile = await api('/api/ordynariat/profile', guardian.token, {
    method: 'POST',
    body: JSON.stringify({ name: 'Próba Opiekuna' }),
  })
  assert.equal(guardianProfile.status, 403)

  const userPatch = await api(`/api/collections/users/records/${pilgrim.user.id}`, pilgrim.token, {
    method: 'PATCH',
    body: JSON.stringify({ name: 'Samodzielna zmiana' }),
  })
  assert.ok([403, 404].includes(userPatch.status), `users PATCH status: ${userPatch.status}`)

  const partPatch = await api(`/api/collections/participants/records/${participant.id}`, pilgrim.token, {
    method: 'PATCH',
    body: JSON.stringify({ phone: '600999888' }),
  })
  assert.ok([403, 404].includes(partPatch.status), `participants PATCH status: ${partPatch.status}`)

  const selfDelete = await api(`/api/collections/users/records/${pilgrim.user.id}`, pilgrim.token, {
    method: 'DELETE',
  })
  assert.ok([403, 404].includes(selfDelete.status), `users DELETE status: ${selfDelete.status}`)

  // Administrator zmienia swój profil przez POST /api/ordynariat/profile i zarządza uczestnikiem.
  const adminProfile = await api('/api/ordynariat/profile', admin.token, {
    method: 'POST',
    body: JSON.stringify({ name: 'Organizator Jan', phone: '600200300' }),
  })
  assert.equal(adminProfile.status, 200, JSON.stringify(adminProfile.body))
  assert.equal(adminProfile.body.name, 'Organizator Jan')

  const adminPartPatch = await api(`/api/collections/participants/records/${participant.id}`, admin.token, {
    method: 'PATCH',
    body: JSON.stringify({ first_name: 'Janusz' }),
  })
  assert.equal(adminPartPatch.status, 200, JSON.stringify(adminPartPatch.body))
  assert.equal(adminPartPatch.body.first_name, 'Janusz')

  const adminDelete = await api('/api/ordynariat/delete-participant', admin.token, {
    method: 'POST',
    body: JSON.stringify({ participantId: participant.id, confirmationName: 'Testowy' }),
  })
  assert.equal(adminDelete.status, 200, JSON.stringify(adminDelete.body))

  const goneUser = await api(`/api/collections/users/records/${pilgrim.user.id}`, su)
  assert.equal(goneUser.status, 404)
})
