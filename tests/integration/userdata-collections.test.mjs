// B-05: kolekcje użytkownika user_points / favorites / push_subscriptions / access_logs / email_messages.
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

test('userdata — pięć kolekcji z kompletem pól (B-05)', { skip: !UP && 'brak serwera PB' }, async () => {
  const token = await adminToken()
  const { body: up } = await getCollection('user_points', token)
  for (const f of ['user', 'pilgrimage', 'name', 'lat', 'lng', 'note']) {
    assert.ok(fieldNames(up).includes(f), `user_points: brak pola ${f}`)
  }
  const { body: fv } = await getCollection('favorites', token)
  for (const f of ['user', 'pilgrimage', 'item_type', 'item_id']) {
    assert.ok(fieldNames(fv).includes(f), `favorites: brak pola ${f}`)
  }
  const { body: ps } = await getCollection('push_subscriptions', token)
  for (const f of ['user', 'pilgrimage', 'endpoint', 'p256dh', 'auth', 'user_agent']) {
    assert.ok(fieldNames(ps).includes(f), `push_subscriptions: brak pola ${f}`)
  }
  const { body: al } = await getCollection('access_logs', token)
  for (const f of ['user', 'pilgrimage', 'action', 'record_count']) {
    assert.ok(fieldNames(al).includes(f), `access_logs: brak pola ${f}`)
  }
  const { body: em } = await getCollection('email_messages', token)
  for (const f of ['to', 'template', 'status', 'error', 'attempts', 'pilgrimage']) {
    assert.ok(fieldNames(em).includes(f), `email_messages: brak pola ${f}`)
  }
})

test('userdata — indeksy i wartości select (B-05)', { skip: !UP && 'brak serwera PB' }, async () => {
  const token = await adminToken()
  const { body: up } = await getCollection('user_points', token)
  assert.ok(up.indexes.some((x) => x.includes('idx_user_points_user')))
  const { body: fv } = await getCollection('favorites', token)
  assert.deepEqual([...fieldByName(fv, 'item_type').values].sort(), ['prayer', 'song'])
  assert.ok(fv.indexes.some((x) => x.includes('idx_favorites_unique')))
  const { body: ps } = await getCollection('push_subscriptions', token)
  assert.ok(ps.indexes.some((x) => x.includes('idx_push_subscriptions_endpoint')))
  const { body: al } = await getCollection('access_logs', token)
  // Kolejne pakiety (E3/R-11) rozszerzyły listę akcji - wymagamy supersetu, nie równości.
  const actions = [...fieldByName(al, 'action').values]
  for (const expected of [
    'list_participants',
    'view_participant',
    'export_participants',
    'export_own_data',
    'delete_data',
    'export_consents',
    'access_log.view',
  ]) {
    assert.ok(actions.includes(expected), `brak akcji ${expected}`)
  }
  assert.ok(al.indexes.some((x) => x.includes('idx_access_logs_created')))
  assert.ok(al.indexes.some((x) => x.includes('idx_access_logs_pilgrimage')))
  const { body: em } = await getCollection('email_messages', token)
  assert.ok(em.indexes.some((x) => x.includes('idx_email_messages_to_created')))
})

test('userdata — zapis ulubionego 200 (B-05 pozytywny)', { skip: !UP && 'brak serwera PB' }, async () => {
  const token = await adminToken()
  const pg = await makePilgrimage(token)
  assert.equal(pg.status, 200)
  const user = await createRecord(
    'users',
    {
      email: `fav-${uid()}@example.com`,
      password: 'x'.repeat(12),
      passwordConfirm: 'x'.repeat(12),
      role: 'user',
      consent_marketing: false,
    },
    token,
  )
  assert.equal(user.status, 200)
  const { status } = await createRecord(
    'favorites',
    {
      user: user.body.id,
      pilgrimage: pg.body.id,
      item_type: 'song',
      item_id: 'abcdefghijklmno',
    },
    token,
  )
  assert.equal(status, 200)
})

test(
  'userdata — NEGATYWNY: duplikat ulubionego odrzucony 400 (B-05)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const pg = await makePilgrimage(token)
    assert.equal(pg.status, 200)
    const user = await createRecord(
      'users',
      {
        email: `dup-${uid()}@example.com`,
        password: 'x'.repeat(12),
        passwordConfirm: 'x'.repeat(12),
        role: 'user',
        consent_marketing: false,
      },
      token,
    )
    assert.equal(user.status, 200)
    const payload = {
      user: user.body.id,
      pilgrimage: pg.body.id,
      item_type: 'prayer',
      item_id: 'abcdefghijklmno',
    }
    assert.equal((await createRecord('favorites', payload, token)).status, 200)
    assert.equal((await createRecord('favorites', payload, token)).status, 400)
  },
)

test(
  'userdata — NEGATYWNY: brak pól z kodem OTP w email_messages (B-05)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const { body: em } = await getCollection('email_messages', token)
    const names = fieldNames(em)
    for (const forbidden of ['otp', 'code', 'otp_id', 'otpId']) {
      assert.ok(!names.includes(forbidden), `email_messages zawiera pole ${forbidden}`)
    }
  },
)

test(
  'userdata — NEGATYWNY: nieznana akcja access_logs odrzucona 400 (B-05)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const { status } = await createRecord('access_logs', { action: 'read' }, token)
    assert.equal(status, 400)
  },
)

test(
  'userdata — NEGATYWNY: duplikat endpoint push odrzucony 400 (B-05)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const pg = await makePilgrimage(token)
    assert.equal(pg.status, 200)
    const user = await createRecord(
      'users',
      {
        email: `push-${uid()}@example.com`,
        password: 'x'.repeat(12),
        passwordConfirm: 'x'.repeat(12),
        role: 'user',
        consent_marketing: false,
      },
      token,
    )
    assert.equal(user.status, 200)
    const endpoint = `https://fcm.googleapis.com/fcm/send/${uid()}`
    const payload = {
      user: user.body.id,
      pilgrimage: pg.body.id,
      endpoint,
      p256dh: 'BPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq',
      auth: 'k7Qm2k7Qm2k7Qm2k7Qm2xY',
    }
    assert.equal((await createRecord('push_subscriptions', payload, token)).status, 200)
    assert.equal((await createRecord('push_subscriptions', payload, token)).status, 400)
  },
)
