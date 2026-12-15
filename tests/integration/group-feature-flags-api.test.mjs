// ADR-0095 (#529): API odmawia funkcji wyłączonych w `groups.disabled_features` (ADR-0093).
// Pielgrzym i opiekun grupy A (funkcje wyłączone) dostają 403; pielgrzym grupy B,
// admin pielgrzymki i kolekcje rdzeniowe bez zmian. Po ponownym włączeniu dostęp wraca.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'

const DENIED = 'Ta funkcja jest wyłączona dla Twojej grupy.'
const ALL_WITH_API = ['chat', 'nagrania', 'dysk', 'dokumenty', 'asystent', 'msza', 'tlumacz']

const server = await ensureTestServer({ port: 8132, env: { TZ: 'UTC' } })
after(() => server.cleanup())
const base = server.base
const su = await superToken(base)

const api = async (method, path, token, body) => {
  const r = await fetch(base + path, {
    method,
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: token } : {}),
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const txt = await r.text()
  let parsed = null
  try {
    parsed = txt ? JSON.parse(txt) : null
  } catch {
    parsed = { raw: txt }
  }
  return { status: r.status, body: parsed }
}
const isFeatureDenied = (r) => r.status === 403 && r.body?.message === DENIED

const uploadFile = async (path, token, fields, fileField, fileName = 'flagi.pdf') => {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.append(key, String(value))
  form.append(fileField, new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), fileName)
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { Authorization: token },
    body: form,
  })
  const body = await response.json()
  assert.equal(response.status, 200, JSON.stringify(body))
  return body
}

const fileToken = async (token) => {
  const response = await api('POST', '/api/files/token', token)
  assert.equal(response.status, 200, JSON.stringify(response.body))
  return response.body.token
}

// Subskrypcja realtime: zwraca status POST /api/realtime (204 = przyjęta).
const subscribeStatus = async (token, topic) => {
  const ctrl = new AbortController()
  const res = await fetch(`${base}/api/realtime`, { signal: ctrl.signal })
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  for (let i = 0; i < 50 && !/clientId/.test(buf); i++) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value)
  }
  const clientId = /"clientId":"([^"]+)"/.exec(buf)[1]
  const sub = await fetch(`${base}/api/realtime`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: token },
    body: JSON.stringify({ clientId, subscriptions: [topic] }),
  })
  const text = await sub.text()
  ctrl.abort()
  return { status: sub.status, body: text ? JSON.parse(text) : null }
}

async function makeUser(role, pilgrimageId, extra = {}) {
  const created = await api('POST', '/api/collections/users/records', su, {
    email: `flagi-${role}-${uid()}@example.com`,
    password: 'haslo-testowe-12345',
    passwordConfirm: 'haslo-testowe-12345',
    verified: true,
    role: 'user',
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const patched = await api('PATCH', `/api/collections/users/records/${created.body.id}`, su, {
    role,
    assigned_pilgrimage: pilgrimageId,
    ...extra,
  })
  assert.equal(patched.status, 200, JSON.stringify(patched.body))
  const imp = await api('POST', `/api/collections/users/impersonate/${created.body.id}`, su)
  assert.equal(imp.status, 200, JSON.stringify(imp.body))
  return { id: created.body.id, token: imp.body.token }
}

async function makeParticipant(user, pilgrimage, group) {
  const r = await api('POST', '/api/collections/participants/records', su, {
    user: user.id,
    pilgrimage,
    group,
    first_name: 'Jan',
    last_name: 'Testowy',
    email: `uczestnik-${uid()}@example.com`,
    phone: '600100200',
    consent_processing: true,
    consent_image: true,
    status: 'confirmed',
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
}

const p1 = await api('POST', '/api/collections/pilgrimages/records', su, {
  name: 'Pielgrzymka flag API',
  slug: `t-${uid()}`,
  edition: 2026,
  start_date: '2026-08-15 06:00:00.000Z',
  end_date: '2026-08-20 18:00:00.000Z',
  status: 'published',
  enrollment_open: true,
  retention_months: 0,
})
assert.equal(p1.status, 200, JSON.stringify(p1.body))
const pid = p1.body.id
const group = async (name) => {
  const r = await api('POST', '/api/collections/groups/records', su, { pilgrimage: pid, name })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body.id
}
const gA = await group('Grupa A')
const gB = await group('Grupa B')
const setFlags = async (list) => {
  const r = await api('PATCH', `/api/collections/groups/records/${gA}`, su, { disabled_features: list })
  assert.equal(r.status, 200, JSON.stringify(r.body))
}

const adminUser = await makeUser('admin', pid)
const guardianUser = await makeUser('opiekun', pid, { guardian_group: gA })
const admin = adminUser.token
const guardianA = guardianUser.token
const userA = await makeUser('user', pid)
const userB = await makeUser('user', pid)
await makeParticipant(userA, pid, gA)
await makeParticipant(userB, pid, gB)
const pilgrimA = userA.token
const pilgrimB = userB.token

const documentWithFile = await uploadFile(
  '/api/collections/pilgrimage_documents/records',
  admin,
  {
    pilgrimage: pid,
    name: 'Dokument z plikiem',
    description: 'Test tokena pliku',
    is_published: true,
    sort_order: 1,
  },
  'file',
)
assert.ok(documentWithFile.file, 'dokument ma zapisany plik')

const rooms = await api(
  'GET',
  `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pid}" && group=""`)}`,
  admin,
)
assert.equal(rooms.status, 200, JSON.stringify(rooms.body))
assert.ok(rooms.body.items?.[0], 'pokój pielgrzymki istnieje')
const roomId = rooms.body.items[0].id
// Czat przyjmuje załączniki tylko zaszyfrowane (ADR-0060/0062): klucz użytkownika i pokoju,
// szyfrogram z IV oraz plik o nazwie `file<n>.bin` (wzorzec z chat-tombstone.test.mjs).
const userKey = await api('POST', '/api/collections/chat_user_keys/records', pilgrimA, {
  user: userA.id,
  public_key: Buffer.from('pub-flag'.padEnd(65, 'x')).toString('base64'),
})
assert.equal(userKey.status, 200, JSON.stringify(userKey.body))
const roomKey = await api('POST', '/api/collections/chat_room_keys/records', pilgrimA, {
  room: roomId,
  user: userA.id,
  key_version: 1,
  wrapped_key: Buffer.from('wrapped-flag'.padEnd(120, 'y')).toString('base64'),
  epoch_root: true,
})
assert.equal(roomKey.status, 200, JSON.stringify(roomKey.body))
const chatWithFile = await uploadFile(
  '/api/collections/chat_messages/records',
  pilgrimA,
  {
    room: roomId,
    type: 'file',
    body: '',
    key_version: 1,
    ciphertext: Buffer.from(`ct-flag-${'z'.repeat(40)}`).toString('base64'),
    iv: Buffer.from('123456789012').toString('base64'),
  },
  'attachments',
  'file0.bin',
)
assert.ok(chatWithFile.attachments?.[0], 'wiadomość ma zapisany załącznik')

const link = await api('POST', '/api/collections/drive_links/records', admin, {
  pilgrimage: pid,
  description: 'Zdjęcia',
  url: 'https://drive.google.com/drive/folders/flagi',
  groups: [],
  sort_order: 1,
})
assert.equal(link.status, 200, JSON.stringify(link.body))

// Żądanie każdej funkcji z API (ADR-0095 pkt 2): odczyt, zapis, trasa własna.
const probes = {
  chat: [
    (t) => api('GET', '/api/collections/chat_rooms/records', t),
    (t) => api('GET', '/api/collections/chat_messages/records', t),
    // Poprawne user i blob przechodzą createRule, które PocketBase sprawdza przed hookiem żądania.
    (t, authId) =>
      api('POST', '/api/collections/chat_key_backups/records', t, { user: authId, blob: 'blob' }),
    (t) => api('GET', '/api/ordynariat/chat/directory', t),
  ],
  nagrania: [
    (t) => api('GET', '/api/collections/recordings/records', t),
    (t) => api('GET', '/api/collections/recording_categories/records', t),
  ],
  dysk: [
    (t) => api('GET', '/api/collections/drive_links/records', t),
    (t) => api('GET', `/api/collections/drive_links/records/${link.body.id}`, t),
  ],
  dokumenty: [(t) => api('GET', '/api/collections/pilgrimage_documents/records', t)],
  asystent: [
    (t) => api('GET', '/api/ordynariat/assistant/search?q=', t),
    (t) => api('POST', '/api/ordynariat/ai/cloudflare/chat', t, {}),
  ],
  msza: [(t) => api('POST', '/api/ordynariat/ai/cloudflare/transcribe', t, {})],
  tlumacz: [(t) => api('POST', '/api/ordynariat/ai/cloudflare/ocr', t, {})],
}

const expectAll = async (who, token, feature, denied, authId) => {
  for (const probe of probes[feature]) {
    const r = await probe(token, authId)
    assert.equal(
      isFeatureDenied(r),
      denied,
      `${who} / ${feature}: oczekiwano ${denied ? 'odmowy' : 'braku odmowy'}, jest ${r.status} ${JSON.stringify(r.body)}`,
    )
  }
}

test('pielgrzym i opiekun grupy z wyłączonymi funkcjami dostają 403 dla każdej funkcji z API', async () => {
  await setFlags(ALL_WITH_API)
  for (const feature of ALL_WITH_API) {
    await expectAll('pielgrzym A', pilgrimA, feature, true, userA.id)
    await expectAll('opiekun A', guardianA, feature, true, guardianUser.id)
  }
})

test('pielgrzym grupy bez flag i admin pielgrzymki bez zmian', async () => {
  await setFlags(ALL_WITH_API)
  for (const feature of ALL_WITH_API) {
    await expectAll('pielgrzym B', pilgrimB, feature, false, userB.id)
    await expectAll('admin', admin, feature, false, adminUser.id)
  }
  const view = await api('GET', `/api/collections/drive_links/records/${link.body.id}`, pilgrimB)
  assert.equal(view.status, 200, 'pielgrzym B widzi link dysku')
})

test('kolekcje rdzeniowe działają dla grupy z wyłączonymi funkcjami', async () => {
  await setFlags(ALL_WITH_API)
  for (const path of ['/api/collections/groups/records', '/api/collections/plan_days/records']) {
    const r = await api('GET', path, pilgrimA)
    assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.body)}`)
  }
})

test('wyłączona tylko jedna funkcja: pozostałe działają', async () => {
  await setFlags(['chat'])
  await expectAll('pielgrzym A', pilgrimA, 'chat', true, userA.id)
  for (const feature of ['nagrania', 'dysk', 'dokumenty', 'asystent', 'msza', 'tlumacz']) {
    await expectAll('pielgrzym A', pilgrimA, feature, false, userA.id)
  }
})

test('trasy wspólne AI działają, póki choć jedna korzystająca funkcja jest włączona', async () => {
  await setFlags(['asystent'])
  for (const [method, path] of [
    ['GET', '/api/ordynariat/ai/cloudflare/status'],
    ['POST', '/api/ordynariat/ai/cloudflare/transcribe'],
    ['POST', '/api/ordynariat/ai/cloudflare/ocr'],
  ]) {
    const response = await api(method, path, pilgrimA, method === 'POST' ? {} : undefined)
    assert.equal(isFeatureDenied(response), false, `${path}: ${JSON.stringify(response.body)}`)
  }

  await setFlags(['asystent', 'tlumacz'])
  const stillEnabled = await api('GET', '/api/ordynariat/ai/cloudflare/status', pilgrimA)
  assert.equal(isFeatureDenied(stillEnabled), false, JSON.stringify(stillEnabled.body))
  await setFlags(['asystent', 'tlumacz', 'msza'])
  const denied = await api('GET', '/api/ordynariat/ai/cloudflare/status', pilgrimA)
  assert.equal(isFeatureDenied(denied), true, JSON.stringify(denied.body))
})

test('realtime: subskrypcja kolekcji czatu odrzucona dla grupy z wyłączonym czatem', async () => {
  await setFlags(['chat'])
  const a = await subscribeStatus(pilgrimA, 'chat_messages')
  assert.equal(a.status, 403, JSON.stringify(a.body))
  const b = await subscribeStatus(pilgrimB, 'chat_messages')
  assert.equal(b.status, 204, JSON.stringify(b.body))
  const core = await subscribeStatus(pilgrimA, 'groups')
  assert.equal(core.status, 204, 'temat rdzeniowy bez zmian')
})

test('plik dokumentu pobierany tokenem query respektuje wyłączenie dokumentów', async () => {
  const token = await fileToken(pilgrimA)
  const url = `${base}/api/files/pilgrimage_documents/${documentWithFile.id}/${documentWithFile.file}?token=${token}`
  await setFlags(['dokumenty'])
  const denied = await fetch(url)
  const deniedBody = await denied.text()
  await setFlags([])
  const allowed = await fetch(url)
  assert.equal(denied.status, 403, deniedBody)
  assert.equal(allowed.status, 200, await allowed.text())
})

test('załącznik czatu pobierany tokenem query respektuje wyłączenie czatu', async () => {
  const token = await fileToken(pilgrimA)
  const fileName = chatWithFile.attachments[0]
  const url = `${base}/api/files/chat_messages/${chatWithFile.id}/${fileName}?token=${token}`
  await setFlags(['chat'])
  const denied = await fetch(url)
  const deniedBody = await denied.text()
  await setFlags([])
  const allowed = await fetch(url)
  assert.equal(denied.status, 403, deniedBody)
  assert.equal(allowed.status, 200, await allowed.text())
})

test('expand z kolekcji rdzeniowej nie ujawnia danych wyłączonej funkcji', async () => {
  await setFlags(['dysk'])
  const path = `/api/collections/pilgrimages/records/${pid}?expand=drive_links_via_pilgrimage`
  const asB = await api('GET', path, pilgrimB)
  assert.equal(asB.status, 200, JSON.stringify(asB.body))
  const linksB = asB.body.expand?.drive_links_via_pilgrimage || []
  assert.ok(
    linksB.some((l) => l.url === 'https://drive.google.com/drive/folders/flagi'),
    `pielgrzym B widzi link w expand: ${JSON.stringify(asB.body.expand)}`,
  )
  const asA = await api('GET', path, pilgrimA)
  assert.equal(asA.status, 200, JSON.stringify(asA.body))
  const linksA = asA.body.expand?.drive_links_via_pilgrimage || []
  assert.ok(linksA.length > 0, 'expand zawiera link do sprawdzenia ukrycia pól')
  for (const l of linksA) {
    assert.equal(l.url, undefined, `expand ujawnia link pielgrzymowi A: ${JSON.stringify(l)}`)
    assert.equal(l.description, undefined)
  }
})

test('ponowne włączenie funkcji przywraca dostęp', async () => {
  await setFlags([])
  for (const feature of ALL_WITH_API) {
    await expectAll('pielgrzym A', pilgrimA, feature, false, userA.id)
  }
})
