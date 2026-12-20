// Z-12: API panelu organizatora (E3-07, E3-11, E3-13, E3-14).
// Sprawdza reguły i endpointy, których nie da się udowodnić samym UI:
// lista użytkowników dla admina, grupa z obcej pielgrzymki, log eksportu,
// znacznik wniosku o usunięcie i twarde usunięcie z potwierdzeniem nazwiska.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, makePilgrimageApi, uid } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8101,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1033',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
  },
})
after(() => cleanup())
const sink = await startSink(1033)
after(() => sink.stop())

const jsonHeaders = (token) => ({ Authorization: token, 'Content-Type': 'application/json' })

const post = async (token, collection, body) => {
  const response = await fetch(`${base}/api/collections/${collection}/records`, {
    method: 'POST',
    headers: jsonHeaders(token),
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json().catch(() => null) }
}

const patch = async (token, collection, id, body) => {
  const response = await fetch(`${base}/api/collections/${collection}/records/${id}`, {
    method: 'PATCH',
    headers: jsonHeaders(token),
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json().catch(() => null) }
}

let su
let admin
let pilgrimage
let otherPilgrimage
let group
let otherGroup
let participant

async function setup() {
  if (admin) return
  su = await superToken(base)
  pilgrimage = await makePilgrimageApi(base, su)
  otherPilgrimage = await makePilgrimageApi(base, su, { name: 'Inna pielgrzymka', slug: `o-${uid()}` })

  // Konto admina zakładamy przez superusera (bez podwójnego OTP - limiter IP
  // jest wspólny dla wszystkich plików testowych), potem jedno logowanie OTP.
  const email = `panel-adm-${uid()}@example.com`
  const created = await post(su, 'users', {
    email,
    role: 'admin',
    assigned_pilgrimage: pilgrimage.id,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  assert.equal(created.status, 200)
  admin = await loginAs(base, email)
  assert.equal(admin.user.role, 'admin')

  group = (
    await post(admin.token, 'groups', {
      pilgrimage: pilgrimage.id,
      name: 'Grupa A',
      color: '#35444C',
    })
  ).body
  otherGroup = (
    await post(su, 'groups', {
      pilgrimage: otherPilgrimage.id,
      name: 'Grupa B',
      color: '#8B0000',
    })
  ).body
  participant = (
    await post(admin.token, 'participants', {
      pilgrimage: pilgrimage.id,
      group: group.id,
      first_name: 'Jan',
      last_name: 'Testowy',
      email: `jan-${uid()}@example.com`,
      phone: '600100200',
      status: 'confirmed',
      consent_processing: true,
    })
  ).body
  assert.ok(group?.id && otherGroup?.id && participant?.id, 'setup: rekordy muszą powstać')
}

test('E3-11 (ADR-0044): admin widzi konta admin/opiekun i uczestników w swoim zakresie', async () => {
  await setup()
  const token = await superToken(base)
  const regular = await loginAs(base, `panel-usr-${uid()}@example.com`)
  const secondAdmin = await post(token, 'users', {
    email: `panel-adm2-${uid()}@example.com`,
    role: 'admin',
    assigned_pilgrimage: pilgrimage.id,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  assert.equal(secondAdmin.status, 200)
  const asAdmin = await fetch(`${base}/api/collections/users/records?perPage=50`, {
    headers: { Authorization: admin.token },
  })
  assert.equal(asAdmin.status, 200)
  const listed = await asAdmin.json()
  assert.ok(
    listed.items.some((item) => item.id === secondAdmin.body.id),
    'admin widzi inne konto admina',
  )
  assert.ok(
    listed.items.some((item) => item.id === regular.user.id),
    'admin widzi konto uczestnika (ADR-0044)',
  )

  const asUser = await fetch(`${base}/api/collections/users/records?perPage=50`, {
    headers: { Authorization: regular.token },
  })
  assert.equal(asUser.status, 200)
  const own = await asUser.json()
  assert.deepEqual(
    own.items.map((item) => item.id),
    [regular.user.id],
    'user widzi wyłącznie własne konto',
  )
  void token
})

test('E3-07: grupa z innej pielgrzymki jest odrzucana przez API', async () => {
  await setup()
  const result = await patch(admin.token, 'participants', participant.id, {
    group: otherGroup.id,
  })
  assert.equal(result.status, 400)
  assert.match(String(result.body?.message ?? ''), /innej pielgrzymki/i)
})

test('E3-14: wniosek o usunięcie i twarde usunięcie z potwierdzeniem nazwiska', async () => {
  await setup()
  const requestedAt = new Date().toISOString()
  const requested = await patch(admin.token, 'participants', participant.id, {
    deletion_requested_at: requestedAt,
  })
  assert.equal(requested.status, 200)

  const list = await fetch(
    `${base}/api/collections/participants/records?filter=${encodeURIComponent(`pilgrimage = "${pilgrimage.id}" && deletion_requested_at != ""`)}`,
    { headers: { Authorization: admin.token } },
  )
  const pending = await list.json()
  assert.equal(pending.items.length, 1, 'wniosek widoczny po filtrze')

  const wrong = await fetch(`${base}/api/ordynariat/delete-participant`, {
    method: 'POST',
    headers: jsonHeaders(admin.token),
    body: JSON.stringify({ participantId: participant.id, confirmationName: 'Nieprawidłowe' }),
  })
  assert.equal(wrong.status, 422)

  const correct = await fetch(`${base}/api/ordynariat/delete-participant`, {
    method: 'POST',
    headers: jsonHeaders(admin.token),
    body: JSON.stringify({ participantId: participant.id, confirmationName: 'Testowy' }),
  })
  assert.equal(correct.status, 200)
  assert.equal((await correct.json()).deleted, true)

  const gone = await fetch(`${base}/api/collections/participants/records/${participant.id}`, {
    headers: { Authorization: su },
  })
  assert.equal(gone.status, 404)

  const logs = await fetch(
    `${base}/api/collections/access_logs/records?filter=${encodeURIComponent('action = "delete_data"')}`,
    { headers: { Authorization: su } },
  )
  const logItems = (await logs.json()).items
  assert.ok(logItems.length >= 1, 'usunięcie zapisane w logu')
  assert.ok(!JSON.stringify(logItems).includes('Testowy'), 'log bez danych osobowych')
})

test('E3-13: log eksportu zapisuje cel, obcy user dostaje 403', async () => {
  await setup()
  const regular = await loginAs(base, `panel-usr-${uid()}@example.com`)
  const exportConsents = await fetch(`${base}/api/ordynariat/log-export`, {
    method: 'POST',
    headers: { Authorization: admin.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'request_deletion',
      pilgrimage: pilgrimage.id,
      count: 999,
      details: 'PII Jan Kowalski',
    }),
  })
  assert.equal(exportConsents.status, 200)

  const logs = await fetch(
    `${base}/api/collections/access_logs/records?filter=${encodeURIComponent('action = "request_deletion"')}`,
    { headers: { Authorization: su } },
  )
  const items = (await logs.json()).items
  assert.equal(items.length, 1)
  assert.equal(items[0].details, 'wniosek o usunięcie')
  assert.ok(!String(items[0].details).includes('Jan Kowalski'))
  assert.equal(items[0].record_count, 1)

  const forbidden = await fetch(`${base}/api/ordynariat/log-export`, {
    method: 'POST',
    headers: { Authorization: regular.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'request_deletion',
      pilgrimage: pilgrimage.id,
      count: 999,
      details: 'PII Jan Kowalski',
    }),
  })
  assert.equal(forbidden.status, 403)
})
