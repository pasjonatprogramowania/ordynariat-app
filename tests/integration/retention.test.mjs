// Retencja (ADR-0085, rodo.md § 3): dane pielgrzymki znikają `end_date + 14 dni`,
// bez karencji i bez raportu. Organizator może przesunąć czystkę polem
// `retention_months` (miesiące, 0-12).
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8093,
  env: {
    RETENTION_EXECUTE: 'true',
    APP_ENV: 'development',
  },
})
after(() => cleanup())

const DAY = 24 * 60 * 60 * 1000
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString()
const uid = () =>
  `${Date.now().toString(36)}${process.pid.toString(36)}${Math.random().toString(36).slice(2, 6)}`

async function api(method, path, token, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null }
}

async function createPilgrim(token) {
  const r = await api('POST', '/api/collections/users/records', token, {
    email: `ret-user-${uid()}@example.com`,
    password: 'x'.repeat(12),
    passwordConfirm: 'x'.repeat(12),
    role: 'user',
    name: 'Jan Retencyjny',
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body
}

async function createParticipant(token, pilgrimageId, userId) {
  const r = await api('POST', '/api/collections/participants/records', token, {
    pilgrimage: pilgrimageId,
    user: userId || '',
    first_name: 'Jan',
    last_name: 'Retencyjny',
    email: `ret-${uid()}@example.com`,
    phone: '500100100',
    pesel: '44051401359',
    health_notes: 'Alergia (fikcja)',
    status: 'confirmed',
    consent_processing: true,
    consent_health: true,
    consent_version: '2026-12-14-v2',
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body
}

async function createPushSubscription(token, userId, pilgrimageId) {
  const r = await api('POST', '/api/collections/push_subscriptions/records', token, {
    user: userId,
    pilgrimage: pilgrimageId,
    endpoint: `https://fcm.googleapis.com/fcm/send/${uid()}`,
    p256dh: 'BPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq',
    auth: 'k7Qm2k7Qm2k7Qm2k7Qm2xY',
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body
}

const runRetention = (token, execute) =>
  api('POST', `/api/ordynariat/retention/run${execute ? '?execute=1' : ''}`, token)

const exists = async (token, collection, id) =>
  (await api('GET', `/api/collections/${collection}/records/${id}`, token)).status === 200

test('czystka: pielgrzymka zakończona 15 dni temu traci uczestników, konta i subskrypcje', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { end_date: daysAgo(15), retention_months: 0 })
  const pilgrim = await createPilgrim(admin)
  const participant = await createParticipant(admin, pilgrimage.id, pilgrim.id)
  const sub = await createPushSubscription(admin, pilgrim.id, pilgrimage.id)

  // Bez execute=1 to tylko podgląd zakresu - nic nie znika.
  const preview = await runRetention(admin, false)
  assert.equal(preview.status, 200, JSON.stringify(preview.body))
  assert.ok(preview.body.scope.pilgrimageIds.includes(pilgrimage.id), JSON.stringify(preview.body))
  assert.ok(await exists(admin, 'participants', participant.id), 'podgląd niczego nie usuwa')

  const run = await runRetention(admin, true)
  assert.equal(run.status, 200, JSON.stringify(run.body))
  assert.ok(run.body.executed.participants >= 1, JSON.stringify(run.body))
  assert.equal(
    await exists(admin, 'participants', participant.id),
    false,
    'uczestnik (PESEL, zdrowie) usunięty',
  )
  assert.equal(await exists(admin, 'users', pilgrim.id), false, 'konto pielgrzyma usunięte')
  assert.equal(await exists(admin, 'push_subscriptions', sub.id), false, 'subskrypcja push usunięta')

  const logs = await api(
    'GET',
    `/api/collections/access_logs/records?perPage=200&filter=${encodeURIComponent("action = 'delete_data'")}`,
    admin,
  )
  assert.ok(
    logs.body.items.some((row) => row.record_count >= 1),
    'czystka zostawia wpis delete_data',
  )
})

test('NEGATYWNY: pielgrzymka zakończona 13 dni temu zostaje nietknięta', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { end_date: daysAgo(13), retention_months: 0 })
  const pilgrim = await createPilgrim(admin)
  const participant = await createParticipant(admin, pilgrimage.id, pilgrim.id)

  const run = await runRetention(admin, true)
  assert.equal(run.status, 200, JSON.stringify(run.body))
  assert.ok(!run.body.scope.pilgrimageIds.includes(pilgrimage.id))
  assert.ok(await exists(admin, 'participants', participant.id), 'uczestnik zostaje')
  assert.ok(await exists(admin, 'users', pilgrim.id), 'konto zostaje')
})

test('NEGATYWNY: przesunięcie czystki (retention_months=1) chroni pielgrzymkę sprzed 15 dni', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { end_date: daysAgo(15), retention_months: 1 })
  const participant = await createParticipant(admin, pilgrimage.id)

  const run = await runRetention(admin, true)
  assert.equal(run.status, 200, JSON.stringify(run.body))
  assert.ok(await exists(admin, 'participants', participant.id), 'przesunięta czystka nie usuwa')
})

test('NEGATYWNY: konto zapisane także na trwającą pielgrzymkę zostaje', async () => {
  const admin = await superToken(base)
  const old = await makePilgrimageApi(base, admin, { end_date: daysAgo(30), retention_months: 0 })
  const current = await makePilgrimageApi(base, admin, { end_date: daysAgo(-10), retention_months: 0 })
  const pilgrim = await createPilgrim(admin)
  const oldParticipant = await createParticipant(admin, old.id, pilgrim.id)
  const currentParticipant = await createParticipant(admin, current.id, pilgrim.id)

  const run = await runRetention(admin, true)
  assert.equal(run.status, 200, JSON.stringify(run.body))
  assert.equal(await exists(admin, 'participants', oldParticipant.id), false, 'stary zapis usunięty')
  assert.ok(await exists(admin, 'participants', currentParticipant.id), 'bieżący zapis zostaje')
  assert.ok(await exists(admin, 'users', pilgrim.id), 'konto z bieżącym zapisem zostaje')
})

test('przesunięcie > 12 miesięcy jest przycinane i zgłaszane', async () => {
  const admin = await superToken(base)
  await makePilgrimageApi(base, admin, { end_date: daysAgo(15), retention_months: 24 })
  const result = await runRetention(admin, false)
  assert.equal(result.status, 200)
  assert.match(result.body.warnings.join(' '), /24/)
})

test('NEGATYWNY: retencję uruchamia tylko superadministrator', async () => {
  const response = await fetch(`${base}/api/ordynariat/retention/run`, { method: 'POST' })
  assert.equal(response.status, 403)
})
