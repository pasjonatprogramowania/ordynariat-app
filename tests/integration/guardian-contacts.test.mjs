// ADR-0072: opiekun czyta książkę kontaktów swojej pielgrzymki (jak pielgrzym),
// zapis kontaktów zostaje przy administracji. Wymaga binarki PocketBase
// (PB_BIN albo pocketbase.exe w katalogu repo); uruchomienie:
// node --test tests/integration/guardian-contacts.test.mjs
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8127,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1036',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
  },
})
after(() => cleanup())
const sink = await startSink(1036)
after(() => sink.stop())

async function api(method, path, token, body) {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let data = null
  try {
    data = await r.json()
  } catch {
    // brak ciała
  }
  return { status: r.status, body: data }
}

let state
async function setup() {
  if (state) return state
  const su = await superToken(base)
  const pgA = await makePilgrimageApi(base, su)
  const pgB = await makePilgrimageApi(base, su, { name: 'Inna pielgrzymka' })
  const groupA = (
    await api('POST', '/api/collections/groups/records', su, { pilgrimage: pgA.id, name: 'Grupa A1' })
  ).body
  const mkPerson = async (pilgrimage, name) =>
    (
      await api('POST', '/api/collections/people/records', su, {
        pilgrimage: pilgrimage.id,
        name,
        role: 'Kontakt',
        phone: '600100200',
      })
    ).body
  const pA1 = await mkPerson(pgA, 'Ksiądz A')
  const pA2 = await mkPerson(pgA, 'Koordynator A')
  const pB = await mkPerson(pgB, 'Ksiądz B')

  const guardianEmail = `guardian-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', su, {
    email: guardianEmail,
    role: 'opiekun',
    assigned_pilgrimage: pgA.id,
    guardian_group: groupA.id,
    password: 'Testowe-haslo-12345',
    passwordConfirm: 'Testowe-haslo-12345',
  })
  if (created.status !== 200) throw new Error(`konto opiekuna: ${JSON.stringify(created.body)}`)
  const guardian = await loginAs(base, guardianEmail)

  const pilgrimEmail = `pilgrim-${uid()}@example.com`
  const pilgrimLogin = await loginAs(base, pilgrimEmail)
  const assigned = await api('PATCH', `/api/collections/users/records/${pilgrimLogin.user.id}`, su, {
    assigned_pilgrimage: pgA.id,
  })
  if (assigned.status !== 200) throw new Error(`przypisanie pielgrzyma: ${JSON.stringify(assigned.body)}`)
  const pilgrim = await loginAs(base, pilgrimEmail)

  state = { su, pgA, pA1, pA2, pB, guardian, pilgrim }
  return state
}

const listIds = (body) => body.items.map((i) => i.id)

test('ADR-0072: opiekun widzi kontakty swojej pielgrzymki, nie obcej', async () => {
  const s = await setup()
  const list = await api('GET', '/api/collections/people/records?perPage=50', s.guardian.token)
  assert.equal(list.status, 200)
  const ids = listIds(list.body)
  assert.ok(ids.includes(s.pA1.id), 'kontakt A1 widoczny dla opiekuna A')
  assert.ok(ids.includes(s.pA2.id), 'kontakt A2 widoczny dla opiekuna A')
  assert.ok(!ids.includes(s.pB.id), 'kontakt obcej pielgrzymki ukryty')
})

test('ADR-0072: opiekun nie czyta kontaktu obcej pielgrzymki po identyfikatorze', async () => {
  const s = await setup()
  const view = await api('GET', `/api/collections/people/records/${s.pB.id}`, s.guardian.token)
  assert.equal(view.status, 404)
})

test('ADR-0072: opiekun nie tworzy, nie zmienia i nie usuwa kontaktów', async () => {
  const s = await setup()
  const created = await api('POST', '/api/collections/people/records', s.guardian.token, {
    pilgrimage: s.pgA.id,
    name: 'Podszywający się',
  })
  assert.ok(created.status >= 400, `create musi być odrzucony, dostał ${created.status}`)

  const patched = await api('PATCH', `/api/collections/people/records/${s.pA1.id}`, s.guardian.token, {
    name: 'Zmieniony przez opiekuna',
  })
  assert.ok(patched.status >= 400, `update musi być odrzucony, dostał ${patched.status}`)

  const deleted = await api('DELETE', `/api/collections/people/records/${s.pA2.id}`, s.guardian.token)
  assert.ok(deleted.status >= 400, `delete musi być odrzucony, dostał ${deleted.status}`)

  const filter = encodeURIComponent(`pilgrimage="${s.pgA.id}"`)
  const su = await api('GET', `/api/collections/people/records?perPage=50&filter=${filter}`, s.su)
  const names = su.body.items.map((i) => i.name).sort()
  assert.deepEqual(names, ['Koordynator A', 'Ksiądz A'], 'stan kontaktów bez zmian po próbach opiekuna')
})

test('ADR-0028: pielgrzym swojej pielgrzymki nadal widzi kontakty (regresja)', async () => {
  const s = await setup()
  const list = await api('GET', '/api/collections/people/records?perPage=50', s.pilgrim.token)
  assert.equal(list.status, 200)
  const ids = listIds(list.body)
  assert.ok(ids.includes(s.pA1.id) && ids.includes(s.pA2.id), 'pielgrzym A widzi kontakty A')
  assert.ok(!ids.includes(s.pB.id), 'pielgrzym A nie widzi kontaktu B')
})

test('ADR-0028: anonim nie widzi kontaktów (regresja)', async () => {
  const s = await setup()
  const list = await api('GET', '/api/collections/people/records?perPage=50', null)
  assert.equal(list.status, 200)
  assert.equal(list.body.items.length, 0, 'anonim dostaje pustą listę, bez kontaktów')
  assert.ok(!listIds(list.body).includes(s.pA1.id), 'anonim nie widzi kontaktu A1')
})
