// ADR-0095 (#529): mapowanie funkcji na kolekcje/trasy/tematy realtime i wyznaczanie
// wyłączonych funkcji użytkownika. Integracja z PocketBase: tests/integration/group-feature-flags-api.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import lib from '../hooks/lib/groupFeatures.js'

test('featureForCollection: czat, nagrania, dysk, dokumenty; reszta bez funkcji', () => {
  assert.equal(lib.featureForCollection('chat_messages'), 'chat')
  assert.equal(lib.featureForCollection('chat_rooms'), 'chat')
  assert.equal(lib.featureForCollection('chat_user_keys'), 'chat')
  assert.equal(lib.featureForCollection('recordings'), 'nagrania')
  assert.equal(lib.featureForCollection('recording_categories'), 'nagrania')
  assert.equal(lib.featureForCollection('recording_sources'), 'nagrania')
  assert.equal(lib.featureForCollection('drive_links'), 'dysk')
  assert.equal(lib.featureForCollection('pilgrimage_documents'), 'dokumenty')
  for (const core of ['groups', 'participants', 'users', 'songs', 'plan_days', 'news', 'chatty', '']) {
    assert.equal(lib.featureForCollection(core), '', core)
  }
})

test('featureForPath: trasy czatu i asystenta; panel admina i reszta bez funkcji', () => {
  assert.equal(lib.featureForPath('/api/ordynariat/chat/directory'), 'chat')
  assert.equal(lib.featureForPath('/api/ordynariat/chat/rooms/abc/members'), 'chat')
  assert.equal(lib.featureForPath('/api/ordynariat/assistant/search'), 'asystent')
  assert.equal(lib.featureForPath('/api/ordynariat/ai/cloudflare/chat'), 'asystent')
  assert.equal(lib.featureForPath('/api/ordynariat/ai/cloudflare/transcribe'), 'asystent')
  assert.equal(lib.featureForPath('/api/ordynariat/admin/cloudflare-ai'), '')
  assert.equal(lib.featureForPath('/api/ordynariat/profile'), '')
  assert.equal(lib.featureForPath('/api/collections/chat_messages/records'), '')
  assert.equal(lib.featureForPath('/api/ordynariat/chatbot'), '')
  assert.equal(lib.featureForPath(''), '')
})

test('featureForTopic: temat realtime kolekcji, rekordu i z opcjami', () => {
  assert.equal(lib.featureForTopic('chat_messages'), 'chat')
  assert.equal(lib.featureForTopic('chat_messages/abc123'), 'chat')
  assert.equal(lib.featureForTopic('chat_messages?options=%7B%7D'), 'chat')
  assert.equal(lib.featureForTopic('drive_links/*'), 'dysk')
  assert.equal(lib.featureForTopic('news'), '')
  assert.equal(lib.featureForTopic('PB_CONNECT'), '')
})

// Atrapa rekordu i aplikacji PocketBase JSVM — tylko metody używane przez bibliotekę.
const record = (collection, fields) => ({
  id: fields.id || 'r' + Math.random().toString(36).slice(2, 8),
  collection: () => ({ name: collection }),
  getString: (k) => (fields[k] === undefined ? '' : String(fields[k])),
  getBool: (k) => fields[k] === true,
  getStringSlice: (k) => fields[k] || [],
})

const fakeApp = ({ participants = [], groups = {}, failGroups = false } = {}) => ({
  calls: [],
  findRecordsByFilter(collection, filter, _sort, _limit, _offset, params) {
    this.calls.push({ collection, filter, params })
    assert.equal(collection, 'participants')
    return participants
      .filter(
        (p) =>
          p.user === params.user &&
          p.pilgrimage === params.pilgrimage &&
          p.status !== 'cancelled' &&
          p.group !== '',
      )
      .map((p) => record('participants', p))
  },
  findRecordById(collection, id) {
    assert.equal(collection, 'groups')
    if (failGroups || !groups[id]) throw new Error('not found')
    return record('groups', { id, disabled_features: groups[id] })
  },
})

test('disabledFeaturesFor: pielgrzym dostaje flagi grupy z zapisu na assigned_pilgrimage', () => {
  const app = fakeApp({
    participants: [
      { user: 'u1', pilgrimage: 'p1', status: 'confirmed', group: 'gA' },
      { user: 'u1', pilgrimage: 'p0', status: 'confirmed', group: 'gOld' },
    ],
    groups: { gA: ['chat', 'dysk'], gOld: ['nagrania'] },
  })
  const pilgrim = record('users', { id: 'u1', role: 'user', assigned_pilgrimage: 'p1' })
  assert.deepEqual(lib.disabledFeaturesFor(app, pilgrim), ['chat', 'dysk'])
  assert.equal(lib.isFeatureBlocked(app, pilgrim, 'chat'), true)
  assert.equal(lib.isFeatureBlocked(app, pilgrim, 'nagrania'), false, 'flagi starej pielgrzymki nie działają')
  assert.equal(lib.isFeatureBlocked(app, pilgrim, ''), false)
})

test('disabledFeaturesFor: zapis anulowany, brak grupy albo brak pielgrzymki = wszystko włączone', () => {
  const app = fakeApp({
    participants: [{ user: 'u1', pilgrimage: 'p1', status: 'cancelled', group: 'gA' }],
    groups: { gA: ['chat'] },
  })
  assert.deepEqual(
    lib.disabledFeaturesFor(app, record('users', { id: 'u1', role: 'user', assigned_pilgrimage: 'p1' })),
    [],
  )
  assert.deepEqual(lib.disabledFeaturesFor(app, record('users', { id: 'u1', role: 'user' })), [])
  const noGroup = fakeApp({
    participants: [{ user: 'u1', pilgrimage: 'p1', status: 'confirmed', group: '' }],
  })
  assert.deepEqual(
    lib.disabledFeaturesFor(noGroup, record('users', { id: 'u1', role: 'user', assigned_pilgrimage: 'p1' })),
    [],
  )
})

test('disabledFeaturesFor: opiekun dostaje flagi guardian_group', () => {
  const app = fakeApp({ groups: { gA: ['dokumenty'] } })
  const guardian = record('users', {
    id: 'o1',
    role: 'opiekun',
    guardian_group: 'gA',
    assigned_pilgrimage: 'p1',
  })
  assert.deepEqual(lib.disabledFeaturesFor(app, guardian), ['dokumenty'])
  assert.equal(app.calls.length, 0, 'opiekun nie potrzebuje zapytania o participants')
})

test('disabledFeaturesFor: admin, superadmin, superuser, konta techniczne i anonim bez flag', () => {
  const app = fakeApp({
    participants: [{ user: 'a1', pilgrimage: 'p1', status: 'confirmed', group: 'gA' }],
    groups: { gA: ['chat'] },
  })
  const exempt = [
    null,
    undefined,
    record('users', { id: 'a1', role: 'admin', assigned_pilgrimage: 'p1', guardian_group: 'gA' }),
    record('users', { id: 'a1', role: 'user', is_superadmin: true, assigned_pilgrimage: 'p1' }),
    record('_superusers', { id: 'a1' }),
    record('push_worker', { id: 'a1' }),
    record('media_worker', { id: 'a1' }),
  ]
  for (const auth of exempt) {
    assert.deepEqual(lib.disabledFeaturesFor(app, auth), [])
    assert.equal(lib.isFeatureBlocked(app, auth, 'chat'), false)
  }
})

test('disabledFeaturesFor: błąd odczytu grupy = wszystko włączone (ADR-0093: brak danych = włączone)', () => {
  const app = fakeApp({ groups: { gA: ['chat'] }, failGroups: true })
  const guardian = record('users', { id: 'o1', role: 'opiekun', guardian_group: 'gA' })
  assert.deepEqual(lib.disabledFeaturesFor(app, guardian), [])
})

const ROOT = new URL('../../../', import.meta.url)

test('FEATURE_COLLECTIONS obejmuje każdą kolekcję chat_* z migracji i tylko istniejące kolekcje', () => {
  const schema = JSON.parse(readFileSync(new URL('apps/api/migrations/expected-schema.json', ROOT), 'utf8'))
  const names = Object.keys(schema.collections)
  for (const name of names.filter((n) => n.startsWith('chat_'))) {
    assert.ok(lib.FEATURE_COLLECTIONS.includes(name), `brak ${name} w FEATURE_COLLECTIONS`)
  }
  for (const name of lib.FEATURE_COLLECTIONS) {
    assert.ok(names.includes(name), `${name} nie istnieje w expected-schema.json`)
  }
})

test('każda trasa własna czatu i asystenta sprawdza flagę grupy na początku handlera', () => {
  const dir = new URL('apps/api/hooks/', ROOT)
  let checked = 0
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.pb.js'))) {
    const source = readFileSync(new URL(file, dir), 'utf8')
    const routes = [...source.matchAll(/^routerAdd\('[A-Z]+', '([^']+)', \(e\) => \{\n([^\n]*\n[^\n]*\n)/gm)]
    for (const [, path, head] of routes) {
      const feature = lib.featureForPath(path)
      if (!feature) continue
      checked++
      assert.ok(
        head.includes('groupFeatures.js') && head.includes(`isFeatureBlocked($app, e.auth, '${feature}')`),
        `${file} ${path}: brak sprawdzenia flagi '${feature}' na początku handlera`,
      )
    }
  }
  assert.ok(checked >= 16, `sprawdzono tylko ${checked} tras`)
})
