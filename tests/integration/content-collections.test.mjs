// B-04: kolekcje treści songs / prayers / plan_days / events / map_points.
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
  slug,
} from './_helpers.mjs'

const UP = await serverUp()
const EVENT_TYPES = ['departure', 'mass', 'meal', 'rest', 'prayer', 'transport', 'other']

test('content — pięć kolekcji z kompletem pól (B-04)', { skip: !UP && 'brak serwera PB' }, async () => {
  const token = await adminToken()
  const { body: s } = await getCollection('songs', token)
  for (const f of [
    'pilgrimage',
    'slug',
    'title',
    'author',
    'category',
    'tags',
    'lines',
    'sort_order',
    'is_published',
    'author_text',
    'author_music',
    'translator',
    'arrangement',
    'death_dates',
    'source_name',
    'source_url',
    'source_page',
    'source_accessed_at',
    'second_source_name',
    'second_source_url',
    'license_status',
    'license_code',
    'license_url',
    'attribution',
    'verified_at',
    'verified_by',
    'verification_note',
  ]) {
    assert.ok(fieldNames(s).includes(f), `songs: brak pola ${f}`)
  }
  const { body: pr } = await getCollection('prayers', token)
  for (const f of [
    'pilgrimage',
    'slug',
    'title',
    'category',
    'subtitle',
    'body',
    'sort_order',
    'is_published',
    'author_text',
    'author_music',
    'translator',
    'arrangement',
    'death_dates',
    'source_name',
    'source_url',
    'source_page',
    'source_accessed_at',
    'second_source_name',
    'second_source_url',
    'license_status',
    'license_code',
    'license_url',
    'attribution',
    'verified_at',
    'verified_by',
    'verification_note',
  ]) {
    assert.ok(fieldNames(pr).includes(f), `prayers: brak pola ${f}`)
  }
  const { body: pd } = await getCollection('plan_days', token)
  for (const f of ['pilgrimage', 'date', 'day_number', 'title', 'route', 'is_published']) {
    assert.ok(fieldNames(pd).includes(f), `plan_days: brak pola ${f}`)
  }
  const { body: e } = await getCollection('events', token)
  for (const f of [
    'pilgrimage',
    'day',
    'slug',
    'title',
    'type',
    'starts_at',
    'ends_at',
    'place_name',
    'address',
    'lat',
    'lng',
    'description',
    'tips',
    'groups',
    'contact_name',
    'contact_role',
    'contact_phone',
    'sort_order',
  ]) {
    assert.ok(fieldNames(e).includes(f), `events: brak pola ${f}`)
  }
  const { body: m } = await getCollection('map_points', token)
  for (const f of [
    'pilgrimage',
    'name',
    'description',
    'lat',
    'lng',
    'category',
    'distance_km',
    'is_published',
  ]) {
    assert.ok(fieldNames(m).includes(f), `map_points: brak pola ${f}`)
  }
})

test(
  'content — events.type ma dokładnie 7 wartości; lines=json, distance_km=number, body=editor (B-04)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const { body: e } = await getCollection('events', token)
    assert.deepEqual([...fieldByName(e, 'type').values].sort(), [...EVENT_TYPES].sort())
    const { body: s } = await getCollection('songs', token)
    assert.equal(fieldByName(s, 'lines').type, 'json')
    const { body: m } = await getCollection('map_points', token)
    assert.equal(fieldByName(m, 'distance_km').type, 'number')
    const { body: pr } = await getCollection('prayers', token)
    assert.equal(fieldByName(pr, 'body').type, 'editor')
    const { body: s2 } = await getCollection('songs', token)
    assert.deepEqual([...fieldByName(s2, 'license_status').values].sort(), [
      'cc_by',
      'cc_by_nd',
      'cc_by_sa',
      'forbidden',
      'licensed',
      'permission',
      'public_domain',
      'unknown',
    ])
  },
)

test('content — indeksy unikalne per pielgrzymka (B-04)', { skip: !UP && 'brak serwera PB' }, async () => {
  const token = await adminToken()
  const { body: s } = await getCollection('songs', token)
  assert.ok(s.indexes.some((x) => x.includes('idx_songs_pilgrimage_slug')))
  const { body: pr } = await getCollection('prayers', token)
  assert.ok(pr.indexes.some((x) => x.includes('idx_prayers_pilgrimage_slug')))
  const { body: pd } = await getCollection('plan_days', token)
  assert.ok(pd.indexes.some((x) => x.includes('idx_plan_days_pilgrimage_number')))
  const { body: e } = await getCollection('events', token)
  for (const i of ['idx_events_pilgrimage_slug', 'idx_events_day', 'idx_events_starts_at']) {
    assert.ok(
      e.indexes.some((x) => x.includes(i)),
      `events: brak indeksu ${i}`,
    )
  }
  const { body: m } = await getCollection('map_points', token)
  assert.ok(m.indexes.some((x) => x.includes('idx_map_points_pilgrimage')))
})

test(
  'content — zapis pieśni z lines round-trip JSON (B-04 pozytywny)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const pg = await makePilgrimage(token)
    assert.equal(pg.status, 200)
    const lines = [{ text: 'Witaj', chords: 'D G' }]
    const { status, body } = await createRecord(
      'songs',
      {
        pilgrimage: pg.body.id,
        slug: slug('song'),
        title: 'Pieśń',
        lines,
        is_published: true,
      },
      token,
    )
    assert.equal(status, 200)
    assert.deepEqual(body.lines, lines)
  },
)

test(
  'content — NEGATYWNY: brak kolekcji chords w bazie (B-04)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const { status } = await getCollection('chords', token)
    assert.equal(status, 404)
  },
)

test(
  'content — NEGATYWNY: nieznany events.type odrzucony 400 (B-04)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const pg = await makePilgrimage(token)
    assert.equal(pg.status, 200)
    const day = await createRecord(
      'plan_days',
      {
        pilgrimage: pg.body.id,
        date: '2026-08-15 06:00:00.000Z',
        day_number: 1,
        is_published: true,
      },
      token,
    )
    assert.equal(day.status, 200)
    const { status } = await createRecord(
      'events',
      {
        pilgrimage: pg.body.id,
        day: day.body.id,
        slug: slug('ev'),
        title: 'X',
        type: 'koncert',
        starts_at: '2026-08-15 08:00:00.000Z',
      },
      token,
    )
    assert.equal(status, 400)
  },
)

test(
  'content — NEGATYWNY: duplikat sluga w tej samej pielgrzymce 400, w innej 200 (B-04)',
  { skip: !UP && 'brak serwera PB' },
  async () => {
    const token = await adminToken()
    const a = await makePilgrimage(token)
    const b = await makePilgrimage(token)
    assert.equal(a.status, 200)
    assert.equal(b.status, 200)
    const payload = (pid) => ({
      pilgrimage: pid,
      slug: 'ten-sam-slug',
      title: 'T',
      lines: [{ text: 'T', chords: 'C' }],
      is_published: true,
    })
    assert.equal((await createRecord('songs', payload(a.body.id), token)).status, 200)
    assert.equal((await createRecord('songs', payload(a.body.id), token)).status, 400)
    assert.equal((await createRecord('songs', payload(b.body.id), token)).status, 200)
  },
)
