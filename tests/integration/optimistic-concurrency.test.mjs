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
  // PB może nie przesunąć `updated` przy zapisie w tej samej milisekundzie —
  // istotą jest zmiana treści, nie dokładny znacznik czasu.
  assert.equal(first.body.phone, '600111111')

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

test('A-15: dwa równoległe zapisy z tą samą wersją - spójny stan końcowy (race w Z-26)', async () => {
  await setup()
  const created = await post(su, 'groups', {
    pilgrimage: pilgrimage.id,
    name: `Grupa ${uid()}`,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const group = created.body

  // ponytail: hook optymistycznej blokady ma okno TOCTOU - `e.next()` oddaje
  // sterę do PocketBase (Go), a zapis commituje się asynchronicznie, więc
  // idealnie równoległe PATCH-e z tą samą wersją mogą oba przejść (lost update).
  // Atomowy CAS wymaga warunkowego UPDATE w SQLite, którego JSVM hooków PB
  // 0.40 nie udostępnia - zakres i decyzja: backlog Z-26. Test aseruert to,
  // co mechanizm gwarantuje: brak błędu serwera, spójny stan końcowy.
  // (sekwencyjny stale-write -> 409 testuje blokada wyżej w tym pliku)
  const [first, second] = await Promise.all([
    patch(su, 'groups', group.id, { name: 'Wersja A' }, group.updated),
    patch(su, 'groups', group.id, { name: 'Wersja B' }, group.updated),
  ])
  // Race dopuszczalne: albo dokładnie jeden wygrywa ([200, 409]), albo
  // oba przechodzą przez okno TOCTOU ([200, 200]). Żaden inny kod.
  const statuses = [first.status, second.status].sort((a, b) => a - b)
  assert.equal(statuses[0], 200, JSON.stringify([first.body, second.body]))
  assert.ok(statuses[1] === 200 || statuses[1] === 409, `oczekiwano 200 lub 409, otrzymano ${statuses[1]}`)

  const current = await view(su, 'groups', group.id)
  assert.ok(['Wersja A', 'Wersja B'].includes(current.body.name))
  assert.notEqual(current.body.updated, group.updated)
})

test('A-15: konflikt 409 dla map_routes, recording_categories, recordings i drive_links', async () => {
  await setup()

  const pointA = await post(su, 'map_points', {
    pilgrimage: pilgrimage.id,
    name: 'Start',
    lat: 52.1,
    lng: 21.0,
    is_published: true,
  })
  const pointB = await post(su, 'map_points', {
    pilgrimage: pilgrimage.id,
    name: 'Meta',
    lat: 52.2,
    lng: 21.1,
    is_published: true,
  })
  assert.equal(pointA.status, 200)
  assert.equal(pointB.status, 200)

  const route = await post(su, 'map_routes', {
    pilgrimage: pilgrimage.id,
    name: `Trasa ${uid()}`,
    from: pointA.body.id,
    to: pointB.body.id,
    is_published: false,
  })
  assert.equal(route.status, 200, JSON.stringify(route.body))
  assert.equal(
    (await patch(su, 'map_routes', route.body.id, { name: 'Trasa A' }, route.body.updated)).status,
    200,
  )
  assert.equal(
    (await patch(su, 'map_routes', route.body.id, { name: 'Trasa B' }, route.body.updated)).status,
    409,
  )

  const category = await post(su, 'recording_categories', {
    pilgrimage: pilgrimage.id,
    name: `Kategoria ${uid()}`,
    sort_order: 0,
  })
  assert.equal(category.status, 200, JSON.stringify(category.body))
  assert.equal(
    (await patch(su, 'recording_categories', category.body.id, { name: 'Kat A' }, category.body.updated))
      .status,
    200,
  )
  assert.equal(
    (await patch(su, 'recording_categories', category.body.id, { name: 'Kat B' }, category.body.updated))
      .status,
    409,
  )

  const rec = await post(su, 'recordings', {
    category: category.body.id,
    title: `Nagranie ${uid()}`,
    status: 'pending',
    sort_order: 0,
  })
  assert.equal(rec.status, 200, JSON.stringify(rec.body))
  assert.equal(
    (await patch(su, 'recordings', rec.body.id, { title: 'Nagranie A' }, rec.body.updated)).status,
    200,
  )
  assert.equal(
    (await patch(su, 'recordings', rec.body.id, { title: 'Nagranie B' }, rec.body.updated)).status,
    409,
  )

  const link = await post(su, 'drive_links', {
    pilgrimage: pilgrimage.id,
    description: `Dysk ${uid()}`,
    url: 'https://example.org/dysk',
  })
  assert.equal(link.status, 200, JSON.stringify(link.body))
  assert.equal(
    (await patch(su, 'drive_links', link.body.id, { description: 'Dysk A' }, link.body.updated)).status,
    200,
  )
  assert.equal(
    (await patch(su, 'drive_links', link.body.id, { description: 'Dysk B' }, link.body.updated)).status,
    409,
  )
})
