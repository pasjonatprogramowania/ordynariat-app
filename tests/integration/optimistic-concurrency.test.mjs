// A-15: dwa klienty (dwa konteksty urządzenia) edytują ten sam rekord.
// Oczekiwane: drugi zapis dostaje 409, a dane z pierwszego zostają nietknięte.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { makePilgrimageApi, superToken, uid } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({ port: 8119, env: { TZ: 'UTC' } })
after(() => cleanup())

const headers = (token, expectedUpdatedAt) => ({
  Authorization: token,
  'Content-Type': 'application/json',
  ...(expectedUpdatedAt ? { 'X-Expected-Updated-At': expectedUpdatedAt } : {}),
})

const post = async (token, collection, body) => {
  const response = await fetch(`${base}/api/collections/${collection}/records`, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json().catch(() => null) }
}

const patch = async (token, collection, id, body, expectedUpdatedAt) => {
  const response = await fetch(`${base}/api/collections/${collection}/records/${id}`, {
    method: 'PATCH',
    headers: headers(token, expectedUpdatedAt),
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json().catch(() => null) }
}

const view = async (token, collection, id) => {
  const response = await fetch(`${base}/api/collections/${collection}/records/${id}`, {
    headers: headers(token),
  })
  return { status: response.status, body: await response.json().catch(() => null) }
}

let su
let pilgrimage

const setup = async () => {
  if (pilgrimage) return
  su = await superToken(base)
  pilgrimage = await makePilgrimageApi(base, su)
}

test('A-15: drugi zapis uczestnika ze starą wersją kończy się 409 bez nadpisania', async () => {
  await setup()
  const created = await post(su, 'participants', {
    pilgrimage: pilgrimage.id,
    first_name: 'Jan',
    last_name: `Testowy-${uid()}`,
    email: `a15-${uid()}@example.com`,
    phone: '600100200',
    status: 'confirmed',
    consent_processing: true,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const participant = created.body

  // Urządzenie A zapisuje na wersji, którą widziało.
  const first = await patch(su, 'participants', participant.id, { phone: '600111111' }, participant.updated)
  assert.equal(first.status, 200, JSON.stringify(first.body))
  assert.notEqual(first.body.updated, participant.updated, 'zapis zmienia wersję rekordu')

  // Urządzenie B ma nadal starą wersję - nie może nadpisać zmiany A.
  const stale = await patch(su, 'participants', participant.id, { phone: '600999999' }, participant.updated)
  assert.equal(stale.status, 409, JSON.stringify(stale.body))
  assert.match(String(stale.body?.message ?? ''), /zmienił się na innym urządzeniu/i)

  const current = await view(su, 'participants', participant.id)
  assert.equal(current.status, 200)
  assert.equal(current.body.phone, '600111111', '409 nie nadpisał zmiany z urządzenia A')

  // Żądanie bez nagłówka wersji działa jak dotąd (aplikacja pielgrzyma).
  const noVersion = await patch(su, 'participants', participant.id, { phone: '600222222' })
  assert.equal(noVersion.status, 200, JSON.stringify(noVersion.body))
})

test('A-15: konflikt działa też dla treści (songs)', async () => {
  await setup()
  const created = await post(su, 'songs', {
    pilgrimage: pilgrimage.id,
    slug: `a15-${uid()}`,
    title: 'Pieśń testowa',
    lines: [{ text: 'Witaj', chords: 'C' }],
    is_published: true,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const song = created.body

  const first = await patch(su, 'songs', song.id, { title: 'Wersja A' }, song.updated)
  assert.equal(first.status, 200, JSON.stringify(first.body))

  const stale = await patch(su, 'songs', song.id, { title: 'Wersja B' }, song.updated)
  assert.equal(stale.status, 409, JSON.stringify(stale.body))

  const current = await view(su, 'songs', song.id)
  assert.equal(current.body.title, 'Wersja A')
})

test('A-15: bieżąca wersja przechodzi', async () => {
  await setup()
  const created = await post(su, 'groups', {
    pilgrimage: pilgrimage.id,
    name: `Grupa ${uid()}`,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const group = created.body

  const updated = await patch(su, 'groups', group.id, { name: 'Grupa A' }, group.updated)
  assert.equal(updated.status, 200, JSON.stringify(updated.body))

  const again = await patch(su, 'groups', group.id, { name: 'Grupa A2' }, updated.body.updated)
  assert.equal(again.status, 200, JSON.stringify(again.body))
})

test('A-15: dwa równoległe zapisy z tą samą wersją - dokładnie jeden wygrywa', async () => {
  await setup()
  const created = await post(su, 'groups', {
    pilgrimage: pilgrimage.id,
    name: `Grupa ${uid()}`,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const group = created.body

  const [first, second] = await Promise.all([
    patch(su, 'groups', group.id, { name: 'Wersja A' }, group.updated),
    patch(su, 'groups', group.id, { name: 'Wersja B' }, group.updated),
  ])
  const statuses = [first.status, second.status].sort((a, b) => a - b)
  assert.deepEqual(statuses, [200, 409])

  const current = await view(su, 'groups', group.id)
  assert.ok(['Wersja A', 'Wersja B'].includes(current.body.name))
})
