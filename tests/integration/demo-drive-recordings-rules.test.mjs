// Konto demo pielgrzyma (ADR-0029 + 1751009500): odczyt `drive_links`,
// `recording_categories` i `recordings` dla wszystkich opublikowanych pielgrzymek.
// Testuje też izolację zwykłego użytkownika (A nie widzi danych B) i brak zapisu.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid, makePilgrimageApi } from './_auth.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const M4A_BYTES = readFileSync(join(ROOT, 'apps', 'api', 'seed', 'data', 'audio', 'chime-demo.m4a'))

const server = await ensureTestServer({ port: 8129, env: { TZ: 'UTC' } })
after(() => server.cleanup())
const base = server.base
const su = await superToken(base)

const api = async (method, path, token, body, { form = false } = {}) => {
  const headers = token ? { Authorization: token } : {}
  if (!form && body !== undefined) headers['Content-Type'] = 'application/json'
  const r = await fetch(base + path, {
    method,
    headers,
    ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
  })
  const txt = await r.text()
  return { status: r.status, body: txt ? JSON.parse(txt) : null }
}

const ids = (r) => (r.body?.items || []).map((item) => item.id).sort()
const denied = (r) => assert.ok([400, 403, 404].includes(r.status), `oczekiwano odmowy, jest ${r.status}`)

async function makeUser({ role = 'user', pilgrimageId = '', demoAll = false } = {}) {
  const email = `demo-rules-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', su, {
    email,
    password: 'haslo-testowe-12345',
    passwordConfirm: 'haslo-testowe-12345',
    verified: true,
    role: 'user',
    consent_marketing: false,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const patched = await api('PATCH', `/api/collections/users/records/${created.body.id}`, su, {
    role,
    assigned_pilgrimage: pilgrimageId,
    demo_all_pilgrimages: demoAll,
  })
  assert.equal(patched.status, 200, JSON.stringify(patched.body))
  const imp = await api('POST', `/api/collections/users/impersonate/${created.body.id}`, su)
  assert.equal(imp.status, 200, JSON.stringify(imp.body))
  return { id: created.body.id, token: imp.body.token }
}

async function makeParticipant(userId, pilgrimageId, groupId, status = 'confirmed') {
  const r = await api('POST', '/api/collections/participants/records', su, {
    user: userId,
    pilgrimage: pilgrimageId,
    group: groupId,
    first_name: 'Jan',
    last_name: 'Testowy',
    email: `ucz-${uid()}@example.com`,
    phone: '+48 500 100 200',
    consent_processing: true,
    consent_image: false,
    status,
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body.id
}

async function createRecording(categoryId, title, status = 'ready') {
  const form = new FormData()
  form.set('category', categoryId)
  form.set('title', title)
  form.set('status', status)
  form.set('duration_s', '2')
  form.set('size_bytes', String(M4A_BYTES.length))
  form.set('audio', new Blob([M4A_BYTES], { type: 'audio/mp4' }), 'sample.m4a')
  const r = await api('POST', '/api/collections/recordings/records', su, form, { form: true })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body.id
}

const pgA = await makePilgrimageApi(base, su, { name: 'Pub A', status: 'published' })
const pgB = await makePilgrimageApi(base, su, { name: 'Pub B', status: 'published' })
const pgDraft = await makePilgrimageApi(base, su, { name: 'Szkic C', status: 'draft' })

const gA1 = (
  await api('POST', '/api/collections/groups/records', su, {
    pilgrimage: pgA.id,
    name: 'Grupa A1',
    sort_order: 1,
  })
).body.id
const gA2 = (
  await api('POST', '/api/collections/groups/records', su, {
    pilgrimage: pgA.id,
    name: 'Grupa A2',
    sort_order: 2,
  })
).body.id
const gB1 = (
  await api('POST', '/api/collections/groups/records', su, {
    pilgrimage: pgB.id,
    name: 'Grupa B1',
    sort_order: 1,
  })
).body.id

const demo = await makeUser({ role: 'user', pilgrimageId: '', demoAll: true })
const userA = await makeUser({ role: 'user', pilgrimageId: pgA.id, demoAll: false })
await makeParticipant(demo.id, pgA.id, gA1, 'confirmed')
await makeParticipant(userA.id, pgA.id, gA1, 'confirmed')

const drivePubGenA = (
  await api('POST', '/api/collections/drive_links/records', su, {
    pilgrimage: pgA.id,
    description: 'Link ogólny A',
    url: 'https://example.org/a-gen',
    groups: [],
  })
).body.id
const drivePubGrpA1 = (
  await api('POST', '/api/collections/drive_links/records', su, {
    pilgrimage: pgA.id,
    description: 'Link grupy A1',
    url: 'https://example.org/a-g1',
    groups: [gA1],
  })
).body.id
const drivePubGrpA2 = (
  await api('POST', '/api/collections/drive_links/records', su, {
    pilgrimage: pgA.id,
    description: 'Link grupy A2 (obcy)',
    url: 'https://example.org/a-g2',
    groups: [gA2],
  })
).body.id
const drivePubGenB = (
  await api('POST', '/api/collections/drive_links/records', su, {
    pilgrimage: pgB.id,
    description: 'Link ogólny B',
    url: 'https://example.org/b-gen',
    groups: [],
  })
).body.id
const drivePubGrpB1 = (
  await api('POST', '/api/collections/drive_links/records', su, {
    pilgrimage: pgB.id,
    description: 'Link grupy B1 (demo niezapisane)',
    url: 'https://example.org/b-g1',
    groups: [gB1],
  })
).body.id
const driveDraft = (
  await api('POST', '/api/collections/drive_links/records', su, {
    pilgrimage: pgDraft.id,
    description: 'Link szkicu',
    url: 'https://example.org/draft',
    groups: [],
  })
).body.id

const catShared = (
  await api('POST', '/api/collections/recording_categories/records', su, {
    name: 'Wspólna',
    sort_order: 1,
  })
).body.id
const catA = (
  await api('POST', '/api/collections/recording_categories/records', su, {
    pilgrimage: pgA.id,
    name: 'Kat A',
    sort_order: 2,
  })
).body.id
const catB = (
  await api('POST', '/api/collections/recording_categories/records', su, {
    pilgrimage: pgB.id,
    name: 'Kat B',
    sort_order: 3,
  })
).body.id
const catDraft = (
  await api('POST', '/api/collections/recording_categories/records', su, {
    pilgrimage: pgDraft.id,
    name: 'Kat Draft',
    sort_order: 4,
  })
).body.id

const recShared = await createRecording(catShared, 'Nagranie wspólne', 'ready')
const recAReady = await createRecording(catA, 'Nagranie A ready', 'ready')
const recAPending = await createRecording(catA, 'Nagranie A pending', 'pending')
const recBReady = await createRecording(catB, 'Nagranie B ready', 'ready')
const recDraftReady = await createRecording(catDraft, 'Nagranie draft ready', 'ready')

test('demo_all_pilgrimages widzi opublikowane drive_links, kategorie i ready nagrania z A i B', async () => {
  const drives = await api('GET', '/api/collections/drive_links/records?perPage=50', demo.token)
  assert.equal(drives.status, 200)
  assert.deepEqual(ids(drives), [drivePubGenA, drivePubGenB, drivePubGrpA1].sort())
  assert.ok(!ids(drives).includes(drivePubGrpA2))
  assert.ok(!ids(drives).includes(drivePubGrpB1))
  assert.ok(!ids(drives).includes(driveDraft))

  const cats = await api('GET', '/api/collections/recording_categories/records?perPage=50', demo.token)
  assert.equal(cats.status, 200)
  assert.deepEqual(ids(cats), [catA, catB, catShared].sort())
  assert.ok(!ids(cats).includes(catDraft))

  const recs = await api('GET', '/api/collections/recordings/records?perPage=50', demo.token)
  assert.equal(recs.status, 200)
  assert.deepEqual(ids(recs), [recAReady, recBReady, recShared].sort())
  assert.ok(!ids(recs).includes(recAPending))
  assert.ok(!ids(recs).includes(recDraftReady))
})

test('zwykły użytkownik A nie widzi danych B, szkiców ani pending; anonim nie widzi nic; demo nie zapisuje', async () => {
  const drivesA = await api('GET', '/api/collections/drive_links/records?perPage=50', userA.token)
  assert.equal(drivesA.status, 200)
  assert.deepEqual(ids(drivesA), [drivePubGenA, drivePubGrpA1].sort())

  const catsA = await api('GET', '/api/collections/recording_categories/records?perPage=50', userA.token)
  assert.equal(catsA.status, 200)
  assert.deepEqual(ids(catsA), [catA, catShared].sort())

  const recsA = await api('GET', '/api/collections/recordings/records?perPage=50', userA.token)
  assert.equal(recsA.status, 200)
  assert.deepEqual(ids(recsA), [recAReady, recShared].sort())

  for (const col of ['drive_links', 'recording_categories', 'recordings']) {
    const anon = await api('GET', `/api/collections/${col}/records?perPage=50`, null)
    assert.equal(anon.status, 200)
    assert.deepEqual(ids(anon), [])
  }

  denied(
    await api('POST', '/api/collections/drive_links/records', demo.token, {
      pilgrimage: pgA.id,
      description: 'Próba',
      url: 'https://example.org/x',
    }),
  )
  denied(await api('DELETE', `/api/collections/drive_links/records/${drivePubGenA}`, demo.token))
  denied(
    await api('POST', '/api/collections/recording_categories/records', demo.token, {
      pilgrimage: pgA.id,
      name: 'Próba',
    }),
  )
})
