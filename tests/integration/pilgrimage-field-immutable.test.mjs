// Pole `pilgrimage` jest niezmienne dla organizatora (#974).
//
// `updateRule` ocenia rekord sprzed zmiany, więc bez hooka `pilgrimageImmutable.pb.js`
// admin A przenosił swój rekord do pielgrzymki B. Dla każdej kolekcji sprawdzamy:
// zmiana A→B odrzucona, zwykła edycja działa, superadmin i superuser przenoszą.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8144,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1055',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    PB_RATE_LIMITS_DISABLED: '1',
  },
})
after(() => cleanup())
const sink = await startSink(1055)
after(() => sink.stop())

async function api(method, path, token, body) {
  const r = await fetch(`${base}/api/${path}`, {
    method,
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return { status: r.status, body: await r.json().catch(() => null) }
}

const records = (collection, id = '') => `collections/${collection}/records${id && `/${id}`}`

let counter = 0
const next = () => (counter += 1)

const su = await superToken(base)
const pgA = await makePilgrimageApi(base, su, { name: 'Pielgrzymka A', slug: 'niezmienna-a' })
const pgB = await makePilgrimageApi(base, su, { name: 'Pielgrzymka B', slug: 'niezmienna-b' })

async function create(collection, data) {
  const r = await api('POST', records(collection), su, data)
  assert.equal(r.status, 200, `setup ${collection}: ${JSON.stringify(r.body)}`)
  return r.body
}

async function account(name, fields) {
  const { user, token } = await loginAs(base, `niezmienne-${name}@example.com`)
  const r = await api('PATCH', records('users', user.id), su, fields)
  assert.equal(r.status, 200, `konto ${name}: ${JSON.stringify(r.body)}`)
  return { id: user.id, token }
}

const adminA = await account('admin', { role: 'admin', assigned_pilgrimage: pgA.id })
const superadmin = await account('super', { role: 'admin', is_superadmin: true })
const pilgrimA = await account('pielgrzym', { role: 'user', assigned_pilgrimage: pgA.id })

const point = (pilgrimage) =>
  create('map_points', { pilgrimage, name: `Punkt ${next()}`, lat: 50.1, lng: 19.1 })
const day = (pilgrimage) =>
  create('plan_days', { pilgrimage, date: '2026-08-15 00:00:00.000Z', day_number: next() })
const pointsA = [await point(pgA.id), await point(pgA.id)]
const pointsB = [await point(pgB.id), await point(pgB.id)]
const dayA = await day(pgA.id)

// data: pola nowego rekordu (bez `pilgrimage`); edit: zwykła edycja; move: pola wymagane przy przeniesieniu.
const CASES = {
  songs: {
    data: () => ({ slug: `s-${next()}`, title: 'Pieśń', lines: [{ text: 'la', chords: 'D' }] }),
    edit: { title: 'Po edycji' },
  },
  prayers: {
    data: () => ({ slug: `m-${next()}`, title: 'Modlitwa', body: 'Treść' }),
    edit: { title: 'Po edycji' },
  },
  plan_days: {
    data: () => ({ date: '2026-08-15 00:00:00.000Z', day_number: next() }),
    edit: { title: 'Po edycji' },
  },
  events: {
    data: () => ({
      day: dayA.id,
      slug: `w-${next()}`,
      title: 'Wydarzenie',
      type: 'other',
      starts_at: '2026-08-15 08:00:00.000Z',
    }),
    edit: { title: 'Po edycji' },
  },
  map_points: {
    data: () => ({ name: 'Punkt', lat: 50.1, lng: 19.1 }),
    edit: { name: 'Po edycji' },
  },
  map_routes: {
    data: () => ({ name: 'Trasa', from: pointsA[0].id, to: pointsA[1].id }),
    edit: { name: 'Po edycji' },
    move: { from: pointsB[0].id, to: pointsB[1].id },
  },
  news: { data: () => ({ title: 'Aktualność', body: 'Treść' }), edit: { title: 'Po edycji' } },
  people: { data: () => ({ name: 'Osoba Testowa' }), edit: { name: 'Po edycji' } },
  pilgrimage_documents: {
    data: () => ({ name: 'Dokument', file_url: 'https://example.org/dokument.pdf' }),
    edit: { name: 'Po edycji' },
  },
  drive_links: {
    data: () => ({ description: 'Link', url: 'https://example.org/dysk' }),
    edit: { description: 'Po edycji' },
  },
  groups: { data: () => ({ name: `Grupa ${next()}` }), edit: { name: 'Po edycji' } },
  participants: {
    data: () => ({
      first_name: 'Jan',
      last_name: 'Przykładowy',
      email: `uczestnik-${next()}@example.com`,
      phone: '600100200',
      birth_date: '1980-01-01 00:00:00.000Z',
      status: 'confirmed',
    }),
    edit: { last_name: 'Zmieniony' },
  },
  recording_categories: { data: () => ({ name: 'Kategoria' }), edit: { name: 'Po edycji' } },
  user_points: {
    data: (owner) => ({ user: owner, name: 'Mój punkt', lat: 50.1, lng: 19.1 }),
    edit: { name: 'Po edycji' },
  },
  favorites: {
    data: (owner) => ({ user: owner, item_type: 'song', item_id: `piesn${next()}` }),
    edit: { item_type: 'prayer' },
  },
}

// Kolekcje z relacją do pielgrzymki, których hook świadomie nie obejmuje, i co je chroni.
const ELSEWHERE = {
  users: 'users-guard.pb.js (assigned_pilgrimage)',
  push_subscriptions: 'osobna reguła tego samego hooka, test niżej',
  chat_pins: 'chatPins.pb.js przywraca pielgrzymkę, test niżej',
  chat_rooms: 'updateRule tylko dla superadmina',
  push_outbox: 'updateRule tylko dla konta push_worker',
}

const pilgrimageOf = async (collection, id) => (await api('GET', records(collection, id), su)).body.pilgrimage

test('każda edytowalna kolekcja z relacją do pielgrzymki ma tu przypadek albo wyjątek', async () => {
  const list = await api('GET', 'collections?perPage=500', su)
  assert.equal(list.status, 200)
  const pilgrimagesId = list.body.items.find((c) => c.name === 'pilgrimages').id
  const editable = list.body.items
    .filter((c) => c.updateRule !== null && c.fields.some((f) => f.collectionId === pilgrimagesId))
    .map((c) => c.name)
  assert.deepEqual(editable.sort(), [...Object.keys(CASES), ...Object.keys(ELSEWHERE)].sort())
})

for (const [collection, { data, edit, move = {} }] of Object.entries(CASES)) {
  test(`${collection}: admin A nie przenosi rekordu do B, zwykła edycja działa`, async () => {
    const record = await create(collection, { pilgrimage: pgA.id, ...data(adminA.id) })

    const moved = await api('PATCH', records(collection, record.id), adminA.token, {
      pilgrimage: pgB.id,
      ...move,
    })
    assert.equal(await pilgrimageOf(collection, record.id), pgA.id, 'rekord zostaje w A')
    assert.equal(moved.status, 400, JSON.stringify(moved.body))

    // Formularze panelu odsyłają też niezmienione `pilgrimage`.
    const edited = await api('PATCH', records(collection, record.id), adminA.token, {
      pilgrimage: pgA.id,
      ...edit,
    })
    assert.equal(edited.status, 200, JSON.stringify(edited.body))
    const [field, value] = Object.entries(edit)[0]
    assert.equal(edited.body[field], value)
  })

  test(`${collection}: superadmin i superuser przenoszą rekord`, async () => {
    for (const token of [superadmin.token, su]) {
      // Dane osobiste edytuje tylko właściciel, więc rekord należy do superadmina.
      const record = await create(collection, { pilgrimage: pgA.id, ...data(superadmin.id) })
      const moved = await api('PATCH', records(collection, record.id), token, {
        pilgrimage: pgB.id,
        ...move,
      })
      assert.equal(moved.status, 200, JSON.stringify(moved.body))
      assert.equal(moved.body.pilgrimage, pgB.id)
    }
  })
}

test('push_subscriptions: tylko własna pielgrzymka albo brak, bez cudzej', async () => {
  const subscription = await create('push_subscriptions', {
    user: pilgrimA.id,
    endpoint: `https://fcm.googleapis.com/fcm/send/test-${next()}`,
    p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url'),
    auth: Buffer.alloc(16, 1).toString('base64url'),
  })
  const patch = (pilgrimage) =>
    api('PATCH', records('push_subscriptions', subscription.id), pilgrimA.token, { pilgrimage })

  // Aplikacja przy ponownej zgodzie zapisuje aktualną pielgrzymkę (upsert po `endpoint`).
  const own = await patch(pgA.id)
  assert.equal(own.status, 200, JSON.stringify(own.body))
  const foreign = await patch(pgB.id)
  assert.equal(foreign.status, 400, JSON.stringify(foreign.body))
  assert.equal(await pilgrimageOf('push_subscriptions', subscription.id), pgA.id)
  const cleared = await patch('')
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body))
})

test('chat_pins: przypięcie zostaje w pielgrzymce A', async () => {
  const room = await create('chat_rooms', { pilgrimage: pgA.id, name: 'Pokój' })
  const pin = await create('chat_pins', {
    pilgrimage: pgA.id,
    room: room.id,
    kind: 'announcement',
    body: 'Ogłoszenie',
    author: adminA.id,
    author_name: 'Organizator',
  })
  await api('PATCH', records('chat_pins', pin.id), adminA.token, { pilgrimage: pgB.id })
  assert.equal(await pilgrimageOf('chat_pins', pin.id), pgA.id)
})

test('users: admin A nie zmienia przypisania konta na pielgrzymkę B', async () => {
  const moved = await api('PATCH', records('users', pilgrimA.id), adminA.token, {
    assigned_pilgrimage: pgB.id,
  })
  assert.equal(moved.status, 403, JSON.stringify(moved.body))
})
