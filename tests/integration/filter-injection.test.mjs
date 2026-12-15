// Test integracyjny automatyczny dla #245: wstrzykiwanie filtrów PocketBase.
//
// Każde wyszukiwanie z panelu i aplikacji buduje filtr z frazą użytkownika
// escapowaną jak w kodzie (`\` -> `\\`, `"` -> `\"`). Sprawdzamy, że API:
// - nie odpowiada 500 dla znaków specjalnych (`" || 1=1 || "`, `\`, `%`, `'`, 500 znaków),
// - nie ujawnia rekordów spoza uprawnień (pielgrzymka B ani przy surowym filtrze z OR),
// - odrzuca lub bezpiecznie ogranicza malformed filtr zamiast zwracać 500.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8132,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1053',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    OTP_MAX_PER_HOUR: '1000',
    PB_RATE_LIMITS_DISABLED: '1',
    APP_ENV: 'test',
    OTP_TEST_ENDPOINT_ENABLED: 'true',
    CONSENT_VERSION: '2026-12-14-v2',
  },
})
after(() => cleanup())
const sink = await startSink(1053)
after(() => sink.stop())

const json = (token) => ({
  ...(token ? { Authorization: token } : {}),
  'Content-Type': 'application/json',
})

async function api(method, path, token, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: json(token),
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let data = null
  try {
    data = await response.json()
  } catch {
    // brak ciała (204/404)
  }
  return { status: response.status, body: data }
}

const esc = (value) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

const PAYLOADS = [
  ['cudzysłów z OR', '" || 1=1 || "'],
  ['backslash', '\\'],
  ['procent', '%'],
  ['apostrof', "'"],
  ['backslash przed cudzysłowem', '\\" || 1=1 || "'],
  ['500 znaków', 'x'.repeat(500)],
]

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

const songPayload = (pgId) => ({
  pilgrimage: pgId,
  slug: `s-${uid()}`,
  title: 'Pieśń testowa',
  lines: [{ text: 'la la', chords: 'D G' }],
  is_published: true,
  ...provenance,
})

const prayerPayload = (pgId) => ({
  pilgrimage: pgId,
  slug: `p-${uid()}`,
  title: 'Modlitwa testowa',
  body: 'Panie, przyjmij tę modlitwę.',
  is_published: true,
  ...provenance,
})

const participantPayload = (pgId, extra = {}) => ({
  pilgrimage: pgId,
  first_name: 'Alicja',
  last_name: 'Testowa',
  email: `uczestnik-${uid()}@example.com`,
  phone: '600100200',
  military_unit: '1 Brygada Pancerna',
  rank: 'kapral',
  position: 'dowódca drużyny',
  consent_processing: true,
  consent_image: true,
  consent_version: '2026-12-14-v2',
  status: 'pending',
  ...extra,
})

async function createUserViaSuperuser(su, overrides = {}) {
  const email = `filt-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', su, {
    email,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
    role: 'user',
    ...overrides,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const session = await loginAs(base, email)
  return { id: created.body.id, email, token: session.token }
}

async function list(collection, filter, token) {
  const query = `perPage=100&filter=${encodeURIComponent(filter)}`
  return api('GET', `/api/collections/${collection}/records?${query}`, token)
}

let su
let pgA
let pgB
let adminA
let adminB
let userA
let participantA
let participantB
let songA
let songB
let prayerA
let prayerB

async function setup() {
  if (su) return
  su = await superToken(base)
  pgA = await makePilgrimageApi(base, su, { name: 'Filtry A' })
  pgB = await makePilgrimageApi(base, su, {
    name: 'Filtry B',
    status: 'draft',
    enrollment_open: false,
  })
  adminA = await createUserViaSuperuser(su, { role: 'admin', assigned_pilgrimage: pgA.id })
  adminB = await createUserViaSuperuser(su, { role: 'admin', assigned_pilgrimage: pgB.id })
  userA = await createUserViaSuperuser(su, { assigned_pilgrimage: pgA.id })

  const createdA = await api(
    'POST',
    '/api/collections/participants/records',
    su,
    participantPayload(pgA.id, { first_name: 'Alicja', last_name: 'Jawna' }),
  )
  const createdB = await api(
    'POST',
    '/api/collections/participants/records',
    su,
    participantPayload(pgB.id, { first_name: 'Tajna', last_name: 'Obca' }),
  )
  participantA = createdA.body
  participantB = createdB.body
  assert.ok(
    participantA?.id && participantB?.id,
    `setup: uczestnicy muszą powstać (${JSON.stringify({ createdA, createdB })})`,
  )

  songA = (await api('POST', '/api/collections/songs/records', su, songPayload(pgA.id))).body
  songB = (await api('POST', '/api/collections/songs/records', su, songPayload(pgB.id))).body
  prayerA = (await api('POST', '/api/collections/prayers/records', su, prayerPayload(pgA.id))).body
  prayerB = (await api('POST', '/api/collections/prayers/records', su, prayerPayload(pgB.id))).body
  assert.ok(songA?.id && songB?.id && prayerA?.id && prayerB?.id, 'setup: treści muszą powstać')
}

const ids = (body) => (body?.items || []).map((item) => item.id)

test('#245 lista uczestników: znaki specjalne nie dają 500 ani danych z obcej pielgrzymki', async () => {
  await setup()
  for (const [label, payload] of PAYLOADS) {
    const q = esc(payload)
    const filter = `pilgrimage = "${esc(pgA.id)}" && (first_name ~ "${q}" || last_name ~ "${q}" || email ~ "${q}")`
    const res = await list('participants', filter, adminA.token)
    assert.equal(res.status, 200, `${label}: status ${res.status}`)
    assert.equal(ids(res.body).includes(participantB.id), false, `${label}: wyciek uczestnika B`)
    for (const item of res.body.items || []) {
      assert.equal(item.pilgrimage, pgA.id, `${label}: obcy rekord na liście`)
    }
  }
})

test('#245 lista użytkowników: znaki specjalne nie dają 500 ani kont z obcej pielgrzymki', async () => {
  await setup()
  for (const [label, payload] of PAYLOADS) {
    const q = esc(payload)
    const filter = `role != "user" && (assigned_pilgrimage = "${esc(pgA.id)}" || assigned_pilgrimage = "") && email ~ "${q}"`
    const res = await list('users', filter, adminA.token)
    assert.equal(res.status, 200, `${label}: status ${res.status}`)
    assert.equal(ids(res.body).includes(adminB.id), false, `${label}: wyciek konta B`)
    for (const item of res.body.items || []) {
      assert.ok(
        item.assigned_pilgrimage === pgA.id || item.assigned_pilgrimage === '',
        `${label}: obce przypisanie na liście`,
      )
    }
  }
})

test('#245 śpiewnik i modlitwy: znaki specjalne nie dają 500 ani treści ze szkicu B', async () => {
  await setup()
  for (const [label, payload] of PAYLOADS) {
    const q = esc(payload)
    for (const collection of ['songs', 'prayers']) {
      const filter = `pilgrimage = "${esc(pgA.id)}" && (title ~ "${q}" || search_text ~ "${q}")`
      const res = await list(collection, filter, userA.token)
      assert.equal(res.status, 200, `${collection}/${label}: status ${res.status}`)
      const hiddenId = collection === 'songs' ? songB.id : prayerB.id
      const visibleId = collection === 'songs' ? songA.id : prayerA.id
      assert.equal(ids(res.body).includes(hiddenId), false, `${collection}/${label}: wyciek z B`)
      if (payload === '%') {
        assert.equal(ids(res.body).includes(visibleId), true, `${collection}: brak wyniku z A`)
      }
    }
  }
})

test('#245 surowy filtr z OR i uszkodzonym cudzysłowem: brak 500 i brak wycieku', async () => {
  await setup()
  const malformed = [
    `pilgrimage = "${pgA.id}" || 1=1`,
    `first_name ~ "\\"`,
    `role != "user" || 1=1`,
    `title ~ "\\"`,
  ]
  for (const [index, filter] of malformed.entries()) {
    for (const [collection, token, hiddenId] of [
      ['participants', adminA.token, participantB.id],
      ['users', adminA.token, adminB.id],
      ['songs', userA.token, songB.id],
      ['prayers', userA.token, prayerB.id],
    ]) {
      const res = await list(collection, filter, token)
      assert.ok(res.status < 500, `${collection}[${index}]: status ${res.status}`)
      if (res.status === 200) {
        assert.equal(ids(res.body).includes(hiddenId), false, `${collection}[${index}]: wyciek danych`)
      }
    }
  }
})
