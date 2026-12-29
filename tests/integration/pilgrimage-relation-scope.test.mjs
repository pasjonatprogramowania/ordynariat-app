// Relacje rekordu organizatora wskazują tylko dane jego pielgrzymki.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8145,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1056',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    PB_RATE_LIMITS_DISABLED: '1',
  },
})
after(() => cleanup())
const sink = await startSink(1056)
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
const pgA = await makePilgrimageApi(base, su, { name: 'Pielgrzymka A', slug: 'relacje-a' })
const pgB = await makePilgrimageApi(base, su, { name: 'Pielgrzymka B', slug: 'relacje-b' })

async function create(collection, data, token = su) {
  const r = await api('POST', records(collection), token, data)
  assert.equal(r.status, 200, `${collection}: ${JSON.stringify(r.body)}`)
  return r.body
}

async function account(name, fields) {
  const { user, token } = await loginAs(base, `relacje-${name}@example.com`)
  const r = await api('PATCH', records('users', user.id), su, fields)
  assert.equal(r.status, 200, `konto ${name}: ${JSON.stringify(r.body)}`)
  return token
}

const admin = await account('admin', { role: 'admin', assigned_pilgrimage: pgA.id })
const superadmin = await account('super', { role: 'admin', is_superadmin: true })

const day = () => ({ date: '2026-08-15 00:00:00.000Z', day_number: next() })
const targets = async (pilgrimage) => ({
  day: (await create('plan_days', { pilgrimage, ...day() })).id,
  groups: (await create('groups', { pilgrimage, name: `Grupa ${next()}` })).id,
  leader_participant: (
    await create('participants', {
      pilgrimage,
      first_name: 'Jan',
      last_name: 'Przykładowy',
      email: `relacje-uczestnik-${next()}@example.com`,
      phone: '600100200',
      birth_date: '1980-01-01 00:00:00.000Z',
      status: 'confirmed',
    })
  ).id,
})
const own = await targets(pgA.id)
const foreign = await targets(pgB.id)

const event = () => ({
  day: own.day,
  slug: `w-${next()}`,
  title: 'Wydarzenie',
  type: 'other',
  starts_at: '2026-08-15 08:00:00.000Z',
})
const link = () => ({ description: 'Link', url: 'https://example.org/dysk' })

// [kolekcja, pole relacji, dane rekordu, zwykła edycja]
const CASES = [
  ['events', 'day', event, { title: 'Po edycji' }],
  ['events', 'groups', event, { title: 'Po edycji' }],
  ['plan_days', 'groups', day, { title: 'Po edycji' }],
  ['news', 'groups', () => ({ title: 'Aktualność', body: 'Treść' }), { title: 'Po edycji' }],
  ['drive_links', 'groups', link, { description: 'Po edycji' }],
  ['recording_categories', 'groups', () => ({ name: `Kategoria ${next()}` }), { name: 'Po edycji' }],
  ['groups', 'leader_participant', () => ({ name: `Grupa ${next()}` }), { name: 'Po edycji' }],
]

// Relacje sprawdzane gdzie indziej; nowa relacja w schemacie musi trafić tu albo do CASES.
const ELSEWHERE = ['map_routes.from', 'map_routes.to', 'participants.group']

test('każda relacja danych pielgrzymki ma sprawdzenie', () => {
  const schema = JSON.parse(
    readFileSync(new URL('../../apps/api/migrations/expected-schema.json', import.meta.url), 'utf8'),
  ).collections
  const relations = Object.entries(schema)
    .filter(
      ([name, { fields, createRule }]) =>
        !name.startsWith('chat_') && createRule !== null && fields.pilgrimage,
    )
    .flatMap(([name, { fields }]) =>
      Object.keys(fields)
        .filter((field) => fields[field] === 'relation' && !['pilgrimage', 'user'].includes(field))
        .map((field) => `${name}.${field}`),
    )
  const covered = [...CASES.map(([collection, field]) => `${collection}.${field}`), ...ELSEWHERE]
  assert.deepEqual(relations.sort(), covered.sort())
})

for (const [collection, field, data, edit] of CASES) {
  const wrap = (id) => (field === 'groups' ? [id] : id)

  test(`${collection}.${field}: tylko dane własnej pielgrzymki`, async () => {
    const fields = (id) => ({ pilgrimage: pgA.id, ...data(), [field]: wrap(id) })
    const created = await create(collection, fields(own[field]), admin)

    const rejected = await api('POST', records(collection), admin, fields(foreign[field]))
    assert.equal(rejected.status, 400, JSON.stringify(rejected.body))

    const path = records(collection, created.id)
    const changed = await api('PATCH', path, admin, { [field]: wrap(foreign[field]) })
    assert.equal(changed.status, 400, JSON.stringify(changed.body))
    const stored = await api('GET', path, su)
    assert.deepEqual(stored.body[field], wrap(own[field]), 'relacja bez zmian')
  })

  test(`${collection}.${field}: stare powiązanie nie blokuje edycji`, async () => {
    const old = await create(collection, { pilgrimage: pgA.id, ...data(), [field]: wrap(foreign[field]) })
    const path = records(collection, old.id)
    // Formularz panelu odsyła też niezmienione relacje.
    const edited = await api('PATCH', path, admin, { ...edit, [field]: old[field] })
    assert.equal(edited.status, 200, JSON.stringify(edited.body))
    const repaired = await api('PATCH', path, admin, { [field]: wrap(own[field]) })
    assert.equal(repaired.status, 200, JSON.stringify(repaired.body))
  })
}

test('dopisanie obcej grupy do własnych jest odrzucone', async () => {
  const news = await create('news', { pilgrimage: pgA.id, title: 'A', body: 'Treść', groups: [own.groups] })
  const path = records('news', news.id)
  for (const body of [
    { groups: [own.groups, foreign.groups] },
    { 'groups+': foreign.groups },
    { '+groups': foreign.groups },
  ]) {
    const r = await api('PATCH', path, admin, body)
    assert.equal(r.status, 400, JSON.stringify(r.body))
  }
})

test('opiekun nie kieruje aktualności do grupy innej pielgrzymki', async () => {
  const guardian = await account('opiekun', {
    role: 'opiekun',
    assigned_pilgrimage: pgA.id,
    guardian_group: own.groups,
  })
  const news = (group) => ({ pilgrimage: pgA.id, title: 'Aktualność', body: 'Treść', groups: [group] })
  await create('news', news(own.groups), guardian)
  const r = await api('POST', records('news'), guardian, news(foreign.groups))
  assert.equal(r.status, 400, JSON.stringify(r.body))
})

test('superadmin może przenosić powiązane rekordy', async () => {
  const moved = await create('events', { pilgrimage: pgA.id, ...event() })
  const r = await api('PATCH', records('events', moved.id), superadmin, { day: foreign.day })
  assert.equal(r.status, 200, JSON.stringify(r.body))
})
