// Konto demo pielgrzyma widzi wszystkie opublikowane pielgrzymki (ADR-0029).
//
// Sprawdza reguły po migracji `1751002100_demo_all_pilgrimages`:
// - użytkownik z flagą `demo_all_pilgrimages` (rola `user`) widzi listę
//   WSZYSTKICH opublikowanych pielgrzymek oraz ich opublikowane treści
//   (plan, wydarzenia, mapa, ogłoszenia, kontakty, dokumenty),
// - nie widzi szkiców ani treści pielgrzymki w szkicu,
// - nie może niczego tworzyć ani zmieniać flagi demo (ani swojej, ani cudzej),
// - zwykły użytkownik bez flagi widzi nadal tylko własną pielgrzymkę.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8107,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1039',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
  },
})
after(() => cleanup())
const sink = await startSink(1039)
after(() => sink.stop())

const json = (token, extra = {}) => ({
  ...(token ? { Authorization: token } : {}),
  'Content-Type': 'application/json',
  ...extra,
})

async function api(method, path, token, body) {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: json(token),
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let data = null
  try {
    data = await r.json()
  } catch {
    // brak ciała (np. 204)
  }
  return { status: r.status, body: data }
}

const provenance = {
  author_text: 'Autor testowy',
  author_music: 'melodia tradycyjna',
  death_dates: 'tekst: Autor testowy (zm. 1900); melodia: tradycyjna (wyd. 1900)',
  source_name: 'Testowe źródło',
  source_url: 'https://example.org/zrodlo',
  source_page: 's. 1',
  source_accessed_at: '2026-10-25 00:00:00.000Z',
  license_status: 'public_domain',
  verified_at: '2026-10-25 00:00:00.000Z',
  verified_by: 'recenzent-testowy',
  verification_note: 'Test bramki publikacji.',
}

const songPayload = (pgId, extra = {}) => ({
  pilgrimage: pgId,
  slug: `s-${uid()}`,
  title: 'Pieśń testowa',
  lines: [{ text: 'la la', chords: 'D G' }],
  is_published: true,
  ...provenance,
  ...extra,
})

const prayerPayload = (pgId, extra = {}) => ({
  pilgrimage: pgId,
  slug: `p-${uid()}`,
  title: 'Modlitwa testowa',
  body: 'Panie, przyjmij tę modlitwę.',
  is_published: true,
  ...provenance,
  ...extra,
})

const dayPayload = (pgId, n = 1) => ({
  pilgrimage: pgId,
  date: '2026-08-15 06:00:00.000Z',
  day_number: n,
  is_published: true,
})

const eventPayload = (pgId, dayId) => ({
  pilgrimage: pgId,
  day: dayId,
  slug: `e-${uid()}`,
  title: 'Msza poranna',
  type: 'mass',
  starts_at: '2026-08-15 08:00:00.000Z',
  place_name: 'Kaplica',
})

const mapPointPayload = (pgId) => ({
  pilgrimage: pgId,
  name: 'Punkt testowy',
  category: 'parking',
  lat: 52.23,
  lng: 21.01,
  is_published: true,
})

const newsPayload = (pgId) => ({
  pilgrimage: pgId,
  title: 'Ogłoszenie testowe',
  body: 'Treść ogłoszenia dla pielgrzymów.',
  is_published: true,
})

const contactPayload = (pgId) => ({
  pilgrimage: pgId,
  name: 'Jan Testowy',
  role: 'Koordynator',
  phone: '+48 000 000 000',
  email: 'kontakt@example.com',
  notes: 'test',
})

const documentPayload = (pgId) => ({
  pilgrimage: pgId,
  name: 'Regulamin testowy',
  description: 'test',
  file_url: '/documents/test.pdf',
  is_published: true,
})

const ids = (listBody) => (listBody?.items || []).map((i) => i.id)

async function createUser(su, overrides = {}) {
  const { user, token } = await loginAs(base, `demo-all-${uid()}@example.com`)
  const id = user.id
  if (Object.keys(overrides).length) {
    const r = await api('PATCH', `/api/collections/users/records/${id}`, su, overrides)
    assert.equal(r.status, 200, `nie udało się ustawić pól konta: ${JSON.stringify(r.body)}`)
  }
  return { id, token }
}

let su
let pgA
let pgB
let pgC
let userU
let demoD
const content = { A: {}, B: {} }

async function setup() {
  if (pgA) return
  su = await superToken(base)
  pgA = await makePilgrimageApi(base, su, { name: 'Pielgrzymka A' })
  pgB = await makePilgrimageApi(base, su, { name: 'Pielgrzymka B' })
  pgC = await makePilgrimageApi(base, su, {
    name: 'Pielgrzymka C',
    status: 'draft',
    enrollment_open: false,
  })
  userU = await createUser(su, { assigned_pilgrimage: pgA.id })
  // Konto demo: rola pielgrzyma z flagą widoczności wszystkich pielgrzymek.
  demoD = await createUser(su, {
    role: 'user',
    demo_all_pilgrimages: true,
    assigned_pilgrimage: pgA.id,
  })

  for (const [key, pg] of [
    ['A', pgA],
    ['B', pgB],
  ]) {
    const song = await api('POST', '/api/collections/songs/records', su, songPayload(pg.id))
    const prayer = await api('POST', '/api/collections/prayers/records', su, prayerPayload(pg.id))
    const day = await api('POST', '/api/collections/plan_days/records', su, dayPayload(pg.id))
    assert.equal(day.status, 200, `setup: dzień ${key}: ${JSON.stringify(day.body)}`)
    const event = await api('POST', '/api/collections/events/records', su, eventPayload(pg.id, day.body.id))
    const point = await api('POST', '/api/collections/map_points/records', su, mapPointPayload(pg.id))
    const news = await api('POST', '/api/collections/news/records', su, newsPayload(pg.id))
    const contact = await api('POST', '/api/collections/people/records', su, contactPayload(pg.id))
    const doc = await api('POST', '/api/collections/pilgrimage_documents/records', su, documentPayload(pg.id))
    for (const [name, res] of [
      ['song', song],
      ['prayer', prayer],
      ['event', event],
      ['point', point],
      ['news', news],
      ['contact', contact],
      ['doc', doc],
    ]) {
      assert.equal(res.status, 200, `setup: ${name} ${key}: ${JSON.stringify(res.body)}`)
    }
    content[key] = {
      song: song.body,
      prayer: prayer.body,
      day: day.body,
      event: event.body,
      point: point.body,
      news: news.body,
      contact: contact.body,
      doc: doc.body,
    }
  }

  // W szkicu C tylko nieopublikowana pieśń — demo nie może jej zobaczyć.
  const draftSong = await api('POST', '/api/collections/songs/records', su, songPayload(pgC.id))
  assert.equal(draftSong.status, 200, `setup: pieśń szkicu: ${JSON.stringify(draftSong.body)}`)
  content.C = { song: draftSong.body }
}

test('demo widzi obie opublikowane pielgrzymki, nie widzi szkicu (ADR-0029)', async () => {
  await setup()
  const list = await api('GET', '/api/collections/pilgrimages/records?perPage=100', demoD.token)
  assert.equal(list.status, 200)
  assert.deepEqual(ids(list.body).sort(), [pgA.id, pgB.id].sort())
  const viewDraft = await api('GET', `/api/collections/pilgrimages/records/${pgC.id}`, demoD.token)
  assert.ok([403, 404].includes(viewDraft.status), `oczekiwano 403/404, jest ${viewDraft.status}`)
})

test('demo widzi plan, wydarzenia, mapę, ogłoszenia, kontakty i dokumenty obu pielgrzymek (ADR-0029)', async () => {
  await setup()
  const checks = [
    ['plan_days', 'day'],
    ['events', 'event'],
    ['map_points', 'point'],
    ['news', 'news'],
    ['people', 'contact'],
    ['pilgrimage_documents', 'doc'],
  ]
  for (const [collection, key] of checks) {
    const list = await api('GET', `/api/collections/${collection}/records?perPage=100`, demoD.token)
    assert.equal(list.status, 200, `${collection}: ${JSON.stringify(list.body)}`)
    assert.ok(ids(list.body).includes(content.A[key].id), `demo nie widzi ${collection} z A`)
    assert.ok(ids(list.body).includes(content.B[key].id), `demo nie widzi ${collection} z B`)
  }
})

test('demo widzi opublikowane pieśni i modlitwy obu pielgrzymek, nie widzi pieśni szkicu (ADR-0029)', async () => {
  await setup()
  for (const [collection, key] of [
    ['songs', 'song'],
    ['prayers', 'prayer'],
  ]) {
    const list = await api('GET', `/api/collections/${collection}/records?perPage=100`, demoD.token)
    assert.equal(list.status, 200)
    assert.ok(ids(list.body).includes(content.A[key].id), `demo nie widzi ${collection} z A`)
    assert.ok(ids(list.body).includes(content.B[key].id), `demo nie widzi ${collection} z B`)
  }
  const songs = await api('GET', '/api/collections/songs/records?perPage=100', demoD.token)
  assert.ok(!ids(songs.body).includes(content.C.song.id), 'pieśń szkicu wyciekła do demo')
  const view = await api('GET', `/api/collections/songs/records/${content.C.song.id}`, demoD.token)
  assert.ok([403, 404].includes(view.status), `oczekiwano 403/404, jest ${view.status}`)
})

test('demo nie tworzy treści (ADR-0029)', async () => {
  await setup()
  const song = await api('POST', '/api/collections/songs/records', demoD.token, songPayload(pgA.id))
  assert.ok([400, 403, 404].includes(song.status), `oczekiwano 400/403/404, jest ${song.status}`)
  const news = await api('POST', '/api/collections/news/records', demoD.token, newsPayload(pgA.id))
  assert.ok([400, 403, 404].includes(news.status), `oczekiwano 400/403/404, jest ${news.status}`)
})

test('demo nie zmienia flagi demo — ani swojej, ani cudzej (ADR-0029)', async () => {
  await setup()
  const own = await api('PATCH', `/api/collections/users/records/${demoD.id}`, demoD.token, {
    demo_all_pilgrimages: false,
  })
  // ADR-0085: updateRule tylko dla admina, więc własny rekord poza regułą daje 404 (nie 403).
  assert.equal(own.status, 404, `oczekiwano 404, jest ${own.status}`)
  const foreign = await api('PATCH', `/api/collections/users/records/${userU.id}`, demoD.token, {
    demo_all_pilgrimages: true,
  })
  assert.ok([403, 404].includes(foreign.status), `oczekiwano 403/404, jest ${foreign.status}`)
})

test('zwykły użytkownik bez flagi widzi nadal tylko własną pielgrzymkę (ADR-0029)', async () => {
  await setup()
  const list = await api('GET', '/api/collections/pilgrimages/records?perPage=100', userU.token)
  assert.equal(list.status, 200)
  assert.deepEqual(ids(list.body), [pgA.id])
  const days = await api('GET', '/api/collections/plan_days/records?perPage=100', userU.token)
  assert.equal(days.status, 200)
  assert.deepEqual(ids(days.body), [content.A.day.id])
})
