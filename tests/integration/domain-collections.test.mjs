// B-03: kolekcje domenowe pilgrimages / groups / participants.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  serverUp,
  adminToken,
  getCollection,
  createRecord,
  fieldNames,
  fieldByName,
  makePilgrimage,
  uid,
} from './_helpers.mjs'

const UP = await serverUp()

test(
  'domain — trzy kolekcje istnieją z kompletem pól (B-03)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const { body: p } = await getCollection('pilgrimages', token)
    for (const f of [
      'name',
      'slug',
      'edition',
      'start_date',
      'end_date',
      'description',
      'hero_image',
      'status',
      'enrollment_open',
      'enrollment_opens_at',
      'enrollment_closes_at',
      'capacity',
      'contact_name',
      'contact_phone',
      'contact_email',
      'privacy_policy_url',
      'collect_pesel',
      'retention_months',
      'ical_token',
    ]) {
      assert.ok(fieldNames(p).includes(f), `pilgrimages: brak pola ${f}`)
    }
    const { body: g } = await getCollection('groups', token)
    for (const f of [
      'pilgrimage',
      'name',
      'leader_name',
      'leader_phone',
      'color',
      'capacity',
      'sort_order',
    ]) {
      assert.ok(fieldNames(g).includes(f), `groups: brak pola ${f}`)
    }
    const { body: pp } = await getCollection('participants', token)
    for (const f of [
      'pilgrimage',
      'user',
      'group',
      'first_name',
      'last_name',
      'email',
      'phone',
      'birth_date',
      'pesel',
      'address',
      'military_unit',
      'rank',
      'position',
      'shirt_size',
      'health_notes',
      'emergency_contact_name',
      'emergency_contact_phone',
      'status',
      'notes',
      'consent_processing',
      'consent_health',
      'consent_image',
      'consent_version',
      'consent_at',
      'consent_ip_hash',
    ]) {
      assert.ok(fieldNames(pp).includes(f), `participants: brak pola ${f}`)
    }
  },
)

test(
  'domain — typy i relacje: pilgrimage wymagane, statusy, shirt_size (B-03)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const { body: pp } = await getCollection('participants', token)
    assert.equal(fieldByName(pp, 'pilgrimage').required, true)
    assert.equal(fieldByName(pp, 'pilgrimage').type, 'relation')
    assert.deepEqual([...fieldByName(pp, 'status').values].sort(), [
      'cancelled',
      'confirmed',
      'pending',
      'waitlist',
    ])
    assert.ok(fieldByName(pp, 'shirt_size').values.includes('XXXL'))
    const { body: g } = await getCollection('groups', token)
    assert.equal(fieldByName(g, 'pilgrimage').required, true)
  },
)

test('domain — indeksy idx_* istnieją (B-03)', { skip: !UP && 'brak serwera PB' }, async () => {
  const token = await adminToken()
  const { body: p } = await getCollection('pilgrimages', token)
  for (const i of ['idx_pilgrimages_slug', 'idx_pilgrimages_status', 'idx_pilgrimages_ical_token']) {
    assert.ok(
      p.indexes.some((x) => x.includes(i)),
      `pilgrimages: brak indeksu ${i}`,
    )
  }
  const { body: g } = await getCollection('groups', token)
  assert.ok(g.indexes.some((x) => x.includes('idx_groups_pilgrimage')))
  const { body: pp } = await getCollection('participants', token)
  for (const i of [
    'idx_participants_pilgrimage',
    'idx_participants_user',
    'idx_participants_status',
    'idx_participants_pilgrimage_user',
  ]) {
    assert.ok(
      pp.indexes.some((x) => x.includes(i)),
      `participants: brak indeksu ${i}`,
    )
  }
})

test(
  'domain — users.active_pilgrimage z osobnej migracji + ical_token min 32 (B-03)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const { body: u } = await getCollection('users', token)
    const ap = fieldByName(u, 'active_pilgrimage')
    assert.ok(ap, 'users: brak pola active_pilgrimage (migracja 1751000101)')
    assert.equal(ap.type, 'relation')
    const { body: p } = await getCollection('pilgrimages', token)
    assert.equal(fieldByName(p, 'ical_token').min, 32)
  },
)

test(
  'domain — NEGATYWNY: zapis bez pielgrzymki odrzucony 400 (B-03)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const { status } = await createRecord(
      'participants',
      {
        first_name: 'Jan',
        last_name: 'Kowalski',
        email: 'jan@example.com',
        phone: '123',
        status: 'pending',
      },
      token,
    )
    assert.equal(status, 400)
  },
)

test(
  'domain — NEGATYWNY: duplikat slug pielgrzymki odrzucony 400 (B-03)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const first = await makePilgrimage(token)
    assert.equal(first.status, 200)
    const dup = await makePilgrimage(token, { slug: first.body.slug })
    assert.equal(dup.status, 400)
  },
)

test(
  'domain — NEGATYWNY: ical_token krótszy niż 32 znaki odrzucony 400 (B-03)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const { status } = await makePilgrimage(token, { ical_token: 'za-krotki' })
    assert.equal(status, 400)
  },
)

test(
  'domain — NEGATYWNY: duplikat ical_token odrzucony 400 (B-03)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const ical = 'a'.repeat(32) + uid()
    const first = await makePilgrimage(token, { ical_token: ical })
    assert.equal(first.status, 200)
    const dup = await makePilgrimage(token, { ical_token: ical })
    assert.equal(dup.status, 400)
  },
)
