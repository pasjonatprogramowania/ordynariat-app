// ADR-0095 (#529): mapowanie funkcji na kolekcje/trasy/tematy realtime i wyznaczanie
// wyłączonych funkcji użytkownika. Integracja z PocketBase: tests/integration/group-feature-flags-api.test.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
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

test('featuresForPath: flagą objęte są tylko trasy czatu; trasy AI nie należą do funkcji (ADR-0105)', () => {
  assert.deepEqual(lib.featuresForPath('/api/ordynariat/chat/directory'), ['chat'])
  assert.deepEqual(lib.featuresForPath('/api/ordynariat/chat/rooms/abc/members'), ['chat'])
  assert.deepEqual(lib.featuresForPath('/api/ordynariat/live-mass/ticket'), ['msza'])
  assert.deepEqual(lib.featuresForPath('/api/ordynariat/live-mass/broadcaster-token'), [])
  assert.deepEqual(lib.featuresForPath('/api/ordynariat/live-mass/status'), [])
  assert.deepEqual(lib.featuresForPath('/api/ordynariat/ai/cloudflare/chat'), [])
  assert.deepEqual(lib.featuresForPath('/api/ordynariat/ai/cloudflare/status'), [])
  assert.deepEqual(lib.featuresForPath('/api/ordynariat/admin/cloudflare-ai'), [])
  assert.deepEqual(lib.featuresForPath('/api/ordynariat/profile'), [])
  assert.deepEqual(lib.featuresForPath('/api/collections/chat_messages/records'), [])
  assert.deepEqual(lib.featuresForPath('/api/ordynariat/chatbot'), [])
  assert.deepEqual(lib.featuresForPath(''), [])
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
  get: (k) => fields[k],
  getString: (k) => (fields[k] === undefined ? '' : String(fields[k])),
  getBool: (k) => fields[k] === true,
  getStringSlice: (k) => fields[k] || [],
})

const groupFields = (id, entry) => {
  if (Array.isArray(entry)) return { id, disabled_features: entry, pilgrimage: '' }
  return {
    id,
    disabled_features: (entry && entry.disabled_features) || [],
    pilgrimage: (entry && entry.pilgrimage) || '',
  }
}

const fakeApp = ({
  participants = [],
  groups = {},
  pilgrimages = {},
  failGroups = false,
  failPilgrimages = false,
  failParticipants = false,
} = {}) => ({
  calls: [],
  findRecordsByFilter(collection, filter, _sort, _limit, _offset, params) {
    this.calls.push({ collection, filter, params })
    assert.equal(collection, 'participants')
    if (failParticipants) throw new Error('participants unavailable')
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
    if (collection === 'groups') {
      if (failGroups || !groups[id]) throw new Error('not found')
      return record('groups', groupFields(id, groups[id]))
    }
    if (collection === 'pilgrimages') {
      if (failPilgrimages || !Object.prototype.hasOwnProperty.call(pilgrimages, id)) {
        throw new Error('not found')
      }
      const entry = pilgrimages[id]
      return record('pilgrimages', {
        id,
        chat_disabled: entry === true || (entry && entry.chat_disabled === true),
      })
    }
    throw new Error(`unexpected collection: ${collection}`)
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

test('isPathBlocked: trasa czatu zablokowana przy wyłączonym czacie, inne trasy nigdy', () => {
  const guardian = record('users', { id: 'o1', role: 'opiekun', guardian_group: 'gA' })
  const appWith = (disabledFeatures) => fakeApp({ groups: { gA: disabledFeatures } })
  assert.equal(lib.isPathBlocked(appWith(['chat']), guardian, '/api/ordynariat/chat/directory'), true)
  assert.equal(lib.isPathBlocked(appWith(['msza']), guardian, '/api/ordynariat/chat/directory'), false)
  assert.equal(lib.isPathBlocked(appWith(['chat']), guardian, '/api/ordynariat/profile'), false)
  assert.equal(
    lib.isPathBlocked(appWith(['chat', 'msza']), guardian, '/api/ordynariat/ai/cloudflare/status'),
    false,
  )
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

test('isPilgrimageChatDisabled: puste id lub błąd odczytu = czat włączony', () => {
  const app = fakeApp({
    pilgrimages: {
      pOn: { chat_disabled: false },
      pOff: { chat_disabled: true },
    },
  })
  assert.equal(lib.isPilgrimageChatDisabled(app, ''), false)
  assert.equal(lib.isPilgrimageChatDisabled(app, null), false)
  assert.equal(lib.isPilgrimageChatDisabled(app, 'missing'), false)
  assert.equal(lib.isPilgrimageChatDisabled(app, 'pOn'), false)
  assert.equal(lib.isPilgrimageChatDisabled(app, 'pOff'), true)
  const broken = fakeApp({ pilgrimages: { pOff: true }, failPilgrimages: true })
  assert.equal(lib.isPilgrimageChatDisabled(broken, 'pOff'), false)
})

test('disabledFeaturesFor: pielgrzym bez grupy dostaje chat z assigned_pilgrimage', () => {
  const app = fakeApp({
    participants: [{ user: 'u1', pilgrimage: 'p1', status: 'confirmed', group: '' }],
    pilgrimages: { p1: { chat_disabled: true } },
  })
  const pilgrim = record('users', { id: 'u1', role: 'user', assigned_pilgrimage: 'p1' })
  assert.deepEqual(lib.disabledFeaturesFor(app, pilgrim), ['chat'])
  assert.equal(lib.isFeatureBlocked(app, pilgrim, 'chat'), true)
  assert.equal(lib.isPathBlocked(app, pilgrim, '/api/ordynariat/chat/directory'), true)
})

test('disabledFeaturesFor: flagi grupy i pielgrzymki sumują się, chat tylko raz', () => {
  const app = fakeApp({
    participants: [{ user: 'u1', pilgrimage: 'p1', status: 'confirmed', group: 'gA' }],
    groups: { gA: { disabled_features: ['dysk', 'chat'], pilgrimage: 'p1' } },
    pilgrimages: { p1: { chat_disabled: true } },
  })
  const pilgrim = record('users', { id: 'u1', role: 'user', assigned_pilgrimage: 'p1' })
  assert.deepEqual(lib.disabledFeaturesFor(app, pilgrim), ['dysk', 'chat'])
})

test('disabledFeaturesFor: błąd jednego źródła nie gubi flag drugiego', () => {
  const pilgrim = record('users', { id: 'u1', role: 'user', assigned_pilgrimage: 'p1' })
  const groupFail = fakeApp({
    participants: [{ user: 'u1', pilgrimage: 'p1', status: 'confirmed', group: 'gA' }],
    groups: { gA: { disabled_features: ['dysk'], pilgrimage: 'p1' } },
    pilgrimages: { p1: { chat_disabled: true } },
    failGroups: true,
  })
  assert.deepEqual(lib.disabledFeaturesFor(groupFail, pilgrim), ['chat'])
  const pgFail = fakeApp({
    participants: [{ user: 'u1', pilgrimage: 'p1', status: 'confirmed', group: 'gA' }],
    groups: { gA: { disabled_features: ['dysk'], pilgrimage: 'p1' } },
    pilgrimages: { p1: { chat_disabled: true } },
    failPilgrimages: true,
  })
  assert.deepEqual(lib.disabledFeaturesFor(pgFail, pilgrim), ['dysk'])
  const participantsFail = fakeApp({
    pilgrimages: { p1: { chat_disabled: true } },
    failParticipants: true,
  })
  assert.deepEqual(lib.disabledFeaturesFor(participantsFail, pilgrim), ['chat'])
})

test('disabledFeaturesFor: opiekun bez grupy bierze assigned_pilgrimage, z grupą pielgrzymkę grupy', () => {
  const noGroupApp = fakeApp({ pilgrimages: { pAssigned: { chat_disabled: true } } })
  const noGroup = record('users', { id: 'o1', role: 'opiekun', assigned_pilgrimage: 'pAssigned' })
  assert.deepEqual(lib.disabledFeaturesFor(noGroupApp, noGroup), ['chat'])

  const groupApp = fakeApp({
    groups: { gA: { disabled_features: ['dokumenty'], pilgrimage: 'pGroup' } },
    pilgrimages: {
      pGroup: { chat_disabled: true },
      pAssigned: { chat_disabled: false },
    },
  })
  const guardian = record('users', {
    id: 'o1',
    role: 'opiekun',
    guardian_group: 'gA',
    assigned_pilgrimage: 'pAssigned',
  })
  assert.deepEqual(lib.disabledFeaturesFor(groupApp, guardian), ['dokumenty', 'chat'])
})

test('disabledFeaturesFor: admin i superadmin bez flag nawet przy wyłączonym czacie pielgrzymki', () => {
  const app = fakeApp({ pilgrimages: { p1: { chat_disabled: true } } })
  const auths = [
    record('users', { id: 'a1', role: 'admin', assigned_pilgrimage: 'p1' }),
    record('users', { id: 'a1', role: 'user', is_superadmin: true, assigned_pilgrimage: 'p1' }),
  ]
  for (const auth of auths) {
    assert.deepEqual(lib.disabledFeaturesFor(app, auth), [])
    assert.equal(lib.isFeatureBlocked(app, auth, 'chat'), false)
  }
})

test('CHAT_OFF_MESSAGE jest stałą biblioteki', () => {
  assert.equal(lib.CHAT_OFF_MESSAGE, 'Czat jest wyłączony w tej pielgrzymce.')
})

test('denialMessageFor: wyłączona pielgrzymka mówi o pielgrzymce, flaga grupy o grupie', () => {
  const app = fakeApp({ pilgrimages: { pOff: { chat_disabled: true }, pOn: { chat_disabled: false } } })
  const pilgrim = record('users', { id: 'u1', role: 'user', assigned_pilgrimage: 'pOff' })
  assert.equal(lib.denialMessageFor(app, pilgrim, 'chat'), lib.CHAT_OFF_MESSAGE)
  assert.equal(
    lib.denialMessageFor(
      app,
      record('users', { id: 'u1', role: 'user', assigned_pilgrimage: 'pOn' }),
      'chat',
    ),
    lib.DENIED_MESSAGE,
  )
  assert.equal(
    lib.denialMessageFor(
      app,
      record('users', { id: 'a1', role: 'admin', assigned_pilgrimage: 'pOff' }),
      'chat',
    ),
    lib.CHAT_OFF_MESSAGE,
    'admin dostaje komunikat o pielgrzymce, nie o grupie',
  )
  assert.equal(lib.denialMessageFor(app, pilgrim, 'nagrania'), lib.DENIED_MESSAGE, 'inne funkcje bez zmian')
  assert.equal(lib.denialMessageFor(app, null, 'chat'), lib.DENIED_MESSAGE)
})

test('denialMessageFor: opiekun dostaje komunikat o pielgrzymce grupy', () => {
  const app = fakeApp({
    groups: { gA: { disabled_features: [], pilgrimage: 'pOff' } },
    pilgrimages: { pOff: { chat_disabled: true }, pOn: { chat_disabled: false } },
  })
  const guardian = record('users', {
    id: 'o1',
    role: 'opiekun',
    guardian_group: 'gA',
    assigned_pilgrimage: 'pOn',
  })
  assert.equal(lib.denialMessageFor(app, guardian, 'chat'), lib.CHAT_OFF_MESSAGE)
  const groupOnly = fakeApp({
    groups: { gA: { disabled_features: ['chat'], pilgrimage: 'pOn' } },
    pilgrimages: { pOn: { chat_disabled: false } },
  })
  assert.equal(lib.denialMessageFor(groupOnly, guardian, 'chat'), lib.DENIED_MESSAGE)
})

const ROOT = new URL('../../../', import.meta.url)

const loadGroupFeatureHooks = (app) => {
  const handlers = {}
  const noop = () => {}
  runInNewContext(readFileSync(new URL('apps/api/hooks/groupFeatures.pb.js', ROOT), 'utf8'), {
    __hooks: '/hooks',
    $app: app,
    ForbiddenError: class ForbiddenError extends Error {},
    require: () => lib,
    onRecordsListRequest: noop,
    onRecordViewRequest: noop,
    onRecordCreateRequest: noop,
    onRecordUpdateRequest: noop,
    onRecordDeleteRequest: noop,
    onFileDownloadRequest: (handler) => {
      handlers.file = handler
    },
    onRealtimeSubscribeRequest: noop,
    onRecordEnrich: (handler) => {
      handlers.enrich = handler
    },
    onRecordAfterUpdateSuccess: (handler, collection) => {
      if (collection === 'pilgrimages') handlers.pilgrimageUpdated = handler
    },
  })
  return handlers
}

test('strażnik plików rozpoznaje konto z tokenu query przy wyłączonej funkcji', () => {
  const app = fakeApp({ groups: { gA: ['dokumenty'] } })
  app.findAuthRecordByToken = (token, type) => {
    assert.equal(token, 'test-file-token')
    assert.equal(type, 'file')
    return record('users', { id: 'o1', role: 'opiekun', guardian_group: 'gA' })
  }
  const handlers = loadGroupFeatureHooks(app)

  let nextCalls = 0
  const event = {
    collection: { name: 'pilgrimage_documents' },
    auth: null,
    requestInfo: () => ({ auth: null, query: { token: 'test-file-token' } }),
    next: () => {
      nextCalls++
    },
  }
  assert.throws(() => handlers.file(event), new RegExp(lib.DENIED_MESSAGE))
  assert.equal(nextCalls, 0)
})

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

test('każda trasa własna czatu sprawdza flagę grupy na początku handlera', () => {
  const dir = new URL('apps/api/hooks/', ROOT)
  let checked = 0
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.pb.js'))) {
    const source = readFileSync(new URL(file, dir), 'utf8')
    const routes = [...source.matchAll(/^routerAdd\('[A-Z]+', '([^']+)', \(e\) => \{\n([^\n]*\n[^\n]*\n)/gm)]
    for (const [, path, head] of routes) {
      const features = lib.featuresForPath(path)
      if (!features.length) continue
      checked++
      const directCheck =
        features.length === 1 && head.includes(`isFeatureBlocked($app, e.auth, '${features[0]}')`)
      const mappedCheck = head.includes(`isPathBlocked($app, e.auth, '${path}')`)
      assert.ok(
        head.includes('groupFeatures.js') && (directCheck || mappedCheck),
        `${file} ${path}: brak sprawdzenia flag '${features.join(', ')}' na początku handlera`,
      )
    }
  }
  assert.ok(checked >= 12, `sprawdzono tylko ${checked} tras`)
})
