// Przypisanie konta do jednej pielgrzymki (ADR-0026).
//
// Sprawdza reguły dostępu po migracji `1751001700_pilgrimage_scope`:
// - anonim nie widzi żadnej pielgrzymki ani treści,
// - użytkownik widzi wyłącznie pielgrzymkę, do której został przypisany,
// - admin pielgrzymki A nie widzi treści B i nie może przypisać konta do B,
// - konto bez przypisania czeka na przydział (zero pielgrzymek),
// - w aplikacji może istnieć tylko jedno konto superadministratora.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8111,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1031',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
  },
})
after(() => cleanup())
const sink = await startSink(1031)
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

const songPayload = (pgId) => ({
  pilgrimage: pgId,
  slug: `s-${uid()}`,
  title: 'Pieśń testowa',
  lines: [{ text: 'la la', chords: 'D G' }],
  is_published: true,
  ...provenance,
})

const ids = (listBody) => (listBody?.items || []).map((i) => i.id)

async function createUser(su, overrides = {}) {
  const { user, token } = await loginAs(base, `scope-${uid()}@example.com`)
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
let adminA
let userA
let unassigned

async function setup() {
  if (pgA) return
  su = await superToken(base)
  pgA = await makePilgrimageApi(base, su, { name: 'Pielgrzymka A' })
  pgB = await makePilgrimageApi(base, su, {
    name: 'Pielgrzymka B',
    status: 'draft',
    enrollment_open: false,
  })
  adminA = await createUser(su, { role: 'admin', assigned_pilgrimage: pgA.id })
  userA = await createUser(su, { assigned_pilgrimage: pgA.id })
  unassigned = await createUser(su)
}

test('anonim nie widzi pielgrzymek (ADR-0026)', async () => {
  await setup()
  const list = await api('GET', '/api/collections/pilgrimages/records?perPage=100')
  if (list.status === 200) assert.deepEqual(ids(list.body), [])
  else assert.ok([403, 404].includes(list.status), `nieoczekiwany status: ${list.status}`)
  const view = await api('GET', `/api/collections/pilgrimages/records/${pgA.id}`)
  assert.ok([403, 404].includes(view.status), `oczekiwano 403/404, jest ${view.status}`)
})

test('użytkownik widzi wyłącznie własną pielgrzymkę', async () => {
  await setup()
  const list = await api('GET', '/api/collections/pilgrimages/records?perPage=100', userA.token)
  assert.equal(list.status, 200)
  assert.deepEqual(ids(list.body), [pgA.id])
  const other = await api('GET', `/api/collections/pilgrimages/records/${pgB.id}`, userA.token)
  assert.ok([403, 404].includes(other.status), `oczekiwano 403/404, jest ${other.status}`)
})

test('konto bez przypisania czeka na przydział (zero pielgrzymek)', async () => {
  await setup()
  const list = await api('GET', '/api/collections/pilgrimages/records?perPage=100', unassigned.token)
  assert.equal(list.status, 200)
  assert.deepEqual(ids(list.body), [])
})

test('admin pielgrzymki A nie widzi ani nie edytuje treści szkicu B', async () => {
  await setup()
  const songA = await api('POST', '/api/collections/songs/records', su, songPayload(pgA.id))
  const songB = await api('POST', '/api/collections/songs/records', su, songPayload(pgB.id))
  assert.ok(songA.body?.id && songB.body?.id, 'setup: pieśni muszą powstać')

  const list = await api('GET', '/api/collections/songs/records?perPage=100', adminA.token)
  assert.equal(list.status, 200)
  assert.deepEqual(ids(list.body), [songA.body.id])
  const view = await api('GET', `/api/collections/songs/records/${songB.body.id}`, adminA.token)
  assert.ok([403, 404].includes(view.status), `oczekiwano 403/404, jest ${view.status}`)
  const update = await api('PATCH', `/api/collections/songs/records/${songB.body.id}`, adminA.token, {
    title: 'Niedozwolona zmiana',
  })
  assert.ok([403, 404].includes(update.status), `oczekiwano 403/404, jest ${update.status}`)
})

test('admin przypisuje konto tylko do swojej pielgrzymki', async () => {
  await setup()
  const assign = await api('PATCH', `/api/collections/users/records/${unassigned.id}`, adminA.token, {
    assigned_pilgrimage: pgA.id,
  })
  assert.equal(assign.status, 200)
  assert.equal(assign.body.assigned_pilgrimage, pgA.id)

  const foreign = await api('PATCH', `/api/collections/users/records/${unassigned.id}`, adminA.token, {
    assigned_pilgrimage: pgB.id,
  })
  assert.equal(foreign.status, 403, `oczekiwano 403, jest ${foreign.status}`)
})

test('admin nie zmienia ról ani flagi superadministratora', async () => {
  await setup()
  const role = await api('PATCH', `/api/collections/users/records/${userA.id}`, adminA.token, {
    role: 'admin',
  })
  assert.equal(role.status, 403, `oczekiwano 403, jest ${role.status}`)
  const flag = await api('PATCH', `/api/collections/users/records/${userA.id}`, adminA.token, {
    is_superadmin: true,
  })
  assert.equal(flag.status, 403, `oczekiwano 403, jest ${flag.status}`)
})

test('użytkownik nie zmienia własnego przypisania ani roli (404 z reguły update, ADR-0085)', async () => {
  await setup()
  // updateRule zawężona do admina: rekord spoza reguły daje 404 zanim zadziała hook (nie 403).
  const assign = await api('PATCH', `/api/collections/users/records/${userA.id}`, userA.token, {
    assigned_pilgrimage: pgB.id,
  })
  assert.equal(assign.status, 404, `oczekiwano 404, jest ${assign.status}`)
  const role = await api('PATCH', `/api/collections/users/records/${userA.id}`, userA.token, {
    role: 'admin',
  })
  assert.equal(role.status, 404, `oczekiwano 404, jest ${role.status}`)
})

test('admin pielgrzymki nie tworzy pielgrzymki', async () => {
  await setup()
  const created = await api('POST', '/api/collections/pilgrimages/records', adminA.token, {
    name: 'Nielegalna',
    slug: `x-${uid()}`,
    edition: 2026,
    start_date: '2026-08-15 06:00:00.000Z',
    end_date: '2026-08-20 18:00:00.000Z',
    status: 'draft',
  })
  assert.ok([400, 403].includes(created.status), `oczekiwano 400/403, jest ${created.status}`)
})

test('drugie konto superadministratora jest odrzucane', async () => {
  await setup()
  const first = await api('PATCH', `/api/collections/users/records/${adminA.id}`, su, {
    is_superadmin: true,
  })
  assert.equal(first.status, 200)

  const second = await api('PATCH', `/api/collections/users/records/${userA.id}`, su, {
    is_superadmin: true,
  })
  assert.equal(second.status, 403, `oczekiwano 403, jest ${second.status}`)

  const all = await api('GET', '/api/collections/pilgrimages/records?perPage=100', adminA.token)
  assert.equal(all.status, 200)
  assert.deepEqual(ids(all.body).sort(), [pgA.id, pgB.id].sort())
})
