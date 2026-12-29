// Issue #967: usunięcie grupy nie może otworzyć jej treści dla całej pielgrzymki.
// Pusta lista `groups` znaczy „dla wszystkich” (ADR-0104), więc API odmawia usunięcia
// grupy, która jest jedyną grupą jakiejś treści.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { loginAs, makePilgrimageApi, superToken, uid } from './_auth.mjs'

const server = await ensureTestServer({ port: 8163, env: { TZ: 'UTC' } })
after(() => server.cleanup())
const base = server.base
const su = await superToken(base)

const api = async (method, path, token, body) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const txt = await r.text()
  return { status: r.status, body: txt ? JSON.parse(txt) : null }
}
const records = (collection) => `/api/collections/${collection}/records`
const create = async (collection, data, token = su) => {
  const r = await api('POST', records(collection), token, data)
  assert.equal(r.status, 200, `${collection}: ${JSON.stringify(r.body)}`)
  return r.body
}
const removeGroup = (id, token = su) => api('DELETE', `${records('groups')}/${id}`, token)
const usage = (ids, token = su) => api('GET', `/api/ordynariat/groups/content-usage?ids=${ids}`, token)

const pilgrimage = await makePilgrimageApi(base, su)
const otherPilgrimage = await makePilgrimageApi(base, su)
const mkGroup = async (name) =>
  (await create('groups', { pilgrimage: pilgrimage.id, name: `${name}-${uid()}` })).id

const login = async (patch) => {
  const u = await loginAs(base, `u-${uid()}@example.com`)
  if (patch) {
    const r = await api('PATCH', `${records('users')}/${u.user.id}`, su, patch)
    assert.equal(r.status, 200, JSON.stringify(r.body))
  }
  return u
}
const admin = await login({ role: 'admin', assigned_pilgrimage: pilgrimage.id })
const adminOther = await login({ role: 'admin', assigned_pilgrimage: otherPilgrimage.id })

const pilgrimIn = async (group) => {
  const u = await login({ assigned_pilgrimage: pilgrimage.id })
  await create('participants', {
    pilgrimage: pilgrimage.id,
    user: u.user.id,
    group,
    first_name: 'Jan',
    last_name: 'Testowy',
    email: `p-${uid()}@example.com`,
    phone: '600100200',
    consent_processing: true,
    status: 'confirmed',
  })
  return u.token
}
const outsider = await pilgrimIn(await mkGroup('Obca'))

let dayNo = 0
const mkDay = (groups) => {
  dayNo += 1
  return create('plan_days', {
    pilgrimage: pilgrimage.id,
    date: `2026-08-${String(dayNo).padStart(2, '0')} 06:00:00.000Z`,
    day_number: dayNo,
    title: `Dzień ${dayNo}`,
    is_published: true,
    groups,
  })
}
const commonDay = await mkDay([])

const KINDS = {
  news: (groups) =>
    create('news', { pilgrimage: pilgrimage.id, title: 'Wpis', body: 'Treść', is_published: true, groups }),
  plan_days: mkDay,
  events: (groups) =>
    create('events', {
      pilgrimage: pilgrimage.id,
      day: commonDay.id,
      slug: `ev-${uid()}`,
      title: 'Wydarzenie',
      type: 'other',
      starts_at: '2026-08-15 08:00:00.000Z',
      groups,
    }),
  drive_links: (groups) =>
    create('drive_links', {
      pilgrimage: pilgrimage.id,
      description: 'Link',
      url: 'https://example.org/plik',
      groups,
    }),
  recording_categories: (groups) =>
    create('recording_categories', { pilgrimage: pilgrimage.id, name: `Kategoria ${uid()}`, groups }),
}

for (const [collection, make] of Object.entries(KINDS)) {
  test(`usunięcie grupy: ${collection} tylko tej grupy blokuje usunięcie i zostaje ukryte dla innych`, async () => {
    const group = await mkGroup('Jedyna')
    const record = await make([group])
    const view = () => api('GET', `${records(collection)}/${record.id}`, outsider)
    assert.equal((await view()).status, 404)

    const removed = await removeGroup(group, admin.token)
    assert.equal(removed.status, 400, JSON.stringify(removed.body))
    assert.match(removed.body.message, /Nie można usunąć grupy/)
    assert.equal((await view()).status, 404, 'treść grupy wyciekła do innej grupy')

    const counts = await usage(group, admin.token)
    assert.equal(counts.status, 200, JSON.stringify(counts.body))
    assert.equal(counts.body.total, 1)
    assert.equal(counts.body.counts[collection], 1)
  })

  test(`usunięcie grupy: ${collection} dwóch grup zostaje tylko dla pozostałej`, async () => {
    const [g1, g2] = [await mkGroup('Pierwsza'), await mkGroup('Druga')]
    const member = await pilgrimIn(g2)
    const record = await make([g1, g2])
    assert.equal((await usage(g1)).body.total, 0)
    assert.equal((await usage(`${g1},${g2}`)).body.total, 1, 'usunięcie obu grup dotyczy tej treści')

    assert.equal((await removeGroup(g1, admin.token)).status, 204)
    assert.equal((await api('GET', `${records(collection)}/${record.id}`, member)).status, 200)
    assert.equal((await api('GET', `${records(collection)}/${record.id}`, outsider)).status, 404)
    assert.equal((await removeGroup(g2, admin.token)).status, 400)
  })
}

test('usunięcie grupy: pokój czatu innego typu niż `group` też blokuje', async () => {
  const group = await mkGroup('Pokoj')
  // Indeks pozwala na jeden pokój `pilgrimage`, więc zawężamy istniejący.
  const rooms = await api(
    'GET',
    `${records('chat_rooms')}?filter=${encodeURIComponent(`pilgrimage="${pilgrimage.id}" && room_type="pilgrimage"`)}`,
    su,
  )
  const patched = await api('PATCH', `${records('chat_rooms')}/${rooms.body.items[0].id}`, su, {
    groups: [group],
  })
  assert.equal(patched.status, 200, JSON.stringify(patched.body))
  assert.equal((await removeGroup(group)).status, 400)
  assert.equal((await usage(group)).body.counts.chat_rooms, 1)
})

test('usunięcie grupy bez treści działa, a licznik podaje wiadomości czatu grupy', async () => {
  const group = await mkGroup('Pusta')
  const rooms = await api(
    'GET',
    `${records('chat_rooms')}?filter=${encodeURIComponent(`group="${group}"`)}`,
    su,
  )
  await create('chat_messages', {
    room: rooms.body.items[0].id,
    pilgrimage: pilgrimage.id,
    group,
    author: admin.user.id,
    author_name: 'Admin T.',
    room_type: 'group',
    type: 'text',
    body: 'Wiadomość testowa',
  })
  const counts = await usage(group, admin.token)
  assert.equal(counts.body.total, 0)
  assert.equal(counts.body.chatMessages, 1)
  assert.equal((await removeGroup(group, admin.token)).status, 204)
})

test('licznik treści: NEGATYWNY - anonim, pielgrzym i admin innej pielgrzymki nie mają dostępu', async () => {
  const group = await mkGroup('Cudza')
  for (const token of [undefined, outsider, adminOther.token]) {
    assert.equal((await usage(group, token ?? '')).status, 403)
  }
  assert.equal((await usage('', admin.token)).status, 400)
  assert.equal((await usage('brakgrupy000000', admin.token)).status, 404)
})

test('każda relacja do `groups` jest objęta ochroną albo świadomie pominięta', async () => {
  const all = await api('GET', '/api/collections?perPage=200', su)
  const groupsId = all.body.items.find((c) => c.name === 'groups').id
  const relations = all.body.items
    .flatMap((c) => c.fields.filter((f) => f.collectionId === groupsId).map((f) => `${c.name}.${f.name}`))
    .sort()
  assert.deepEqual(relations, [
    'chat_messages.group', // pokój decyduje o widoczności
    'chat_pins.group', // jw.
    'chat_rooms.group',
    'chat_rooms.groups',
    'drive_links.groups',
    'events.groups',
    'news.groups',
    'participants.group', // panel przenosi uczestników przed usunięciem
    'plan_days.groups',
    'recording_categories.groups',
    'users.guardian_group', // przypisanie opiekuna, nie treść
  ])
})

test('pielgrzymka: kaskadowe usunięcie pielgrzymki z grupą działa jak przed zmianą', async () => {
  const pg = await makePilgrimageApi(base, su)
  const group = (await create('groups', { pilgrimage: pg.id, name: `K-${uid()}` })).id
  assert.equal((await removeGroup(group)).status, 204)
  const rooms = await api(
    'GET',
    `${records('chat_rooms')}?filter=${encodeURIComponent(`pilgrimage="${pg.id}"`)}`,
    su,
  )
  for (const room of rooms.body.items) {
    assert.equal((await api('DELETE', `${records('chat_rooms')}/${room.id}`, su)).status, 204)
  }
  assert.equal((await api('DELETE', `${records('pilgrimages')}/${pg.id}`, su)).status, 204)
})
