// Kontakty i dokumenty pielgrzymki (ADR-0028).
//
// Sprawdza reguły po migracji `1751002000_contacts_and_documents`:
// - `people` i `pilgrimage_documents`: odczyt dla przypisanego pielgrzyma
//   i admina własnej pielgrzymki, zapis tylko dla admina (i superadmina),
// - anonim i konto z innej pielgrzymki nie widzą cudzych kontaktów/dokumentów.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8105,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1037',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
  },
})
after(() => cleanup())
const sink = await startSink(1037)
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

const ids = (listBody) => (listBody?.items || []).map((i) => i.id)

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

async function createUser(su, overrides = {}) {
  const { user, token } = await loginAs(base, `contacts-${uid()}@example.com`)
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
let contactA
let contactB
let docA
let docB

async function setup() {
  if (pgA) return
  su = await superToken(base)
  pgA = await makePilgrimageApi(base, su, { name: 'Pielgrzymka A' })
  pgB = await makePilgrimageApi(base, su, { name: 'Pielgrzymka B' })
  adminA = await createUser(su, { role: 'admin', assigned_pilgrimage: pgA.id })
  userA = await createUser(su, { assigned_pilgrimage: pgA.id })
  unassigned = await createUser(su)

  const cA = await api('POST', '/api/collections/people/records', su, contactPayload(pgA.id))
  const cB = await api('POST', '/api/collections/people/records', su, contactPayload(pgB.id))
  const dA = await api('POST', '/api/collections/pilgrimage_documents/records', su, documentPayload(pgA.id))
  const dB = await api('POST', '/api/collections/pilgrimage_documents/records', su, documentPayload(pgB.id))
  assert.equal(cA.status, 200, `setup: kontakt A: ${JSON.stringify(cA.body)}`)
  assert.equal(cB.status, 200, `setup: kontakt B: ${JSON.stringify(cB.body)}`)
  assert.equal(dA.status, 200, `setup: dokument A: ${JSON.stringify(dA.body)}`)
  assert.equal(dB.status, 200, `setup: dokument B: ${JSON.stringify(dB.body)}`)
  contactA = cA.body
  contactB = cB.body
  docA = dA.body
  docB = dB.body
}

test('anonim nie widzi kontaktów ani dokumentów (ADR-0028)', async () => {
  await setup()
  const people = await api('GET', '/api/collections/people/records?perPage=100')
  if (people.status === 200) {
    assert.deepEqual(ids(people.body), [])
    assert.ok(!JSON.stringify(people.body).includes('Jan Testowy'), 'wyciek kontaktu do anonima')
  } else {
    assert.ok([403, 404].includes(people.status), `nieoczekiwany status people: ${people.status}`)
  }
  const docs = await api('GET', '/api/collections/pilgrimage_documents/records?perPage=100')
  if (docs.status === 200) {
    assert.deepEqual(ids(docs.body), [])
    assert.ok(!JSON.stringify(docs.body).includes('Regulamin testowy'), 'wyciek dokumentu do anonima')
  } else {
    assert.ok([403, 404].includes(docs.status), `nieoczekiwany status documents: ${docs.status}`)
  }
  const viewContact = await api('GET', `/api/collections/people/records/${contactA.id}`)
  assert.ok([403, 404].includes(viewContact.status), `oczekiwano 403/404, jest ${viewContact.status}`)
  const viewDoc = await api('GET', `/api/collections/pilgrimage_documents/records/${docA.id}`)
  assert.ok([403, 404].includes(viewDoc.status), `oczekiwano 403/404, jest ${viewDoc.status}`)
})

test('pielgrzym czyta kontakty i dokumenty własnej pielgrzymki, nie cudzej', async () => {
  await setup()
  const people = await api('GET', '/api/collections/people/records?perPage=100', userA.token)
  assert.equal(people.status, 200)
  assert.deepEqual(ids(people.body), [contactA.id])
  const docs = await api('GET', '/api/collections/pilgrimage_documents/records?perPage=100', userA.token)
  assert.equal(docs.status, 200)
  assert.deepEqual(ids(docs.body), [docA.id])

  const viewContact = await api('GET', `/api/collections/people/records/${contactA.id}`, userA.token)
  assert.equal(viewContact.status, 200)
  assert.equal(viewContact.body.name, 'Jan Testowy')
  const viewDoc = await api('GET', `/api/collections/pilgrimage_documents/records/${docA.id}`, userA.token)
  assert.equal(viewDoc.status, 200)
  assert.equal(viewDoc.body.name, 'Regulamin testowy')

  const foreignContact = await api('GET', `/api/collections/people/records/${contactB.id}`, userA.token)
  assert.ok([403, 404].includes(foreignContact.status), `oczekiwano 403/404, jest ${foreignContact.status}`)
  const foreignDoc = await api('GET', `/api/collections/pilgrimage_documents/records/${docB.id}`, userA.token)
  assert.ok([403, 404].includes(foreignDoc.status), `oczekiwano 403/404, jest ${foreignDoc.status}`)
})

test('admin tworzy kontakty i dokumenty w swojej pielgrzymce, nie w cudzej', async () => {
  await setup()
  const contact = await api('POST', '/api/collections/people/records', adminA.token, contactPayload(pgA.id))
  assert.equal(contact.status, 200, `admin A → A: ${JSON.stringify(contact.body)}`)
  const doc = await api(
    'POST',
    '/api/collections/pilgrimage_documents/records',
    adminA.token,
    documentPayload(pgA.id),
  )
  assert.equal(doc.status, 200, `admin A → A: ${JSON.stringify(doc.body)}`)

  const foreignContact = await api(
    'POST',
    '/api/collections/people/records',
    adminA.token,
    contactPayload(pgB.id),
  )
  assert.ok([400, 403].includes(foreignContact.status), `oczekiwano 400/403, jest ${foreignContact.status}`)
  const foreignDoc = await api(
    'POST',
    '/api/collections/pilgrimage_documents/records',
    adminA.token,
    documentPayload(pgB.id),
  )
  assert.ok([400, 403].includes(foreignDoc.status), `oczekiwano 400/403, jest ${foreignDoc.status}`)
})

test('konto bez przypisania nie widzi kontaktów ani dokumentów', async () => {
  await setup()
  const people = await api('GET', '/api/collections/people/records?perPage=100', unassigned.token)
  assert.equal(people.status, 200)
  assert.deepEqual(ids(people.body), [])
  const docs = await api('GET', '/api/collections/pilgrimage_documents/records?perPage=100', unassigned.token)
  assert.equal(docs.status, 200)
  assert.deepEqual(ids(docs.body), [])
})

test('superadmin widzi kontakty i dokumenty obu pielgrzymek', async () => {
  await setup()
  const { user, token } = await loginAs(base, `super-${uid()}@example.com`)
  const patched = await api('PATCH', `/api/collections/users/records/${user.id}`, su, {
    role: 'admin',
    is_superadmin: true,
    assigned_pilgrimage: pgA.id,
  })
  assert.equal(patched.status, 200, `setup superadmina: ${JSON.stringify(patched.body)}`)

  const people = await api('GET', '/api/collections/people/records?perPage=100', token)
  assert.equal(people.status, 200)
  // Test admina powyżej mógł dodać własne rekordy w A — sprawdzamy nadzbiór.
  assert.ok(ids(people.body).includes(contactA.id), 'superadmin widzi kontakt A')
  assert.ok(ids(people.body).includes(contactB.id), 'superadmin widzi kontakt B')
  const docs = await api('GET', '/api/collections/pilgrimage_documents/records?perPage=100', token)
  assert.equal(docs.status, 200)
  assert.ok(ids(docs.body).includes(docA.id), 'superadmin widzi dokument A')
  assert.ok(ids(docs.body).includes(docB.id), 'superadmin widzi dokument B')
})
