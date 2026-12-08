// Nagrania (ADR-0069): schemat i reguły dostępu.
//
// - `recording_categories` i `recordings`: pielgrzym widzi tylko `ready`
//   swojej pielgrzymki i kategorie wspólne; admin zapisuje tylko we własnej
//   pielgrzymce; anonim nic nie widzi;
// - `recording_sources` (oryginał): wyłącznie admin pielgrzymki i konto
//   techniczne `media_worker`; plik chroniony tokenem (protected);
// - `media_worker`: odczyt oczekujących, aktualizacja statusu, bez reszty.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8124,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1050',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
  },
})
after(() => cleanup())
const sink = await startSink(1050)
after(() => sink.stop())

async function api(method, path, token, body, { form = false } = {}) {
  const headers = token ? { Authorization: token } : {}
  if (!form && body !== undefined) headers['Content-Type'] = 'application/json'
  const r = await fetch(`${base}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
  })
  let data = null
  try {
    data = await r.json()
  } catch {
    // brak ciała (np. 204)
  }
  return { status: r.status, body: data }
}

// Minimalny poprawny nagłówek WAV (8 kHz, mono, 16 bit) z ciszą; bez zależności od ffmpeg.
function wavBytes(seconds = 1) {
  const rate = 8000
  const dataSize = rate * seconds * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  return buf
}

const ids = (body) => (body?.items || []).map((item) => item.id)
// Id oczekującego nagrania pielgrzymki A z testu widoczności (współdzielone między testami pliku).
let pendingAId = null

async function createPilgrimUser(su, pilgrimageId) {
  const { user, token } = await loginAs(base, `rec-pilgrim-${uid()}@example.com`)
  const r = await api('PATCH', `/api/collections/users/records/${user.id}`, su, {
    role: 'user',
    assigned_pilgrimage: pilgrimageId,
  })
  assert.equal(r.status, 200, `ustawienie pielgrzyma: ${JSON.stringify(r.body)}`)
  return { id: user.id, token }
}

async function createAdminUser(su, pilgrimageId) {
  const { user, token } = await loginAs(base, `rec-admin-${uid()}@example.com`)
  const r = await api('PATCH', `/api/collections/users/records/${user.id}`, su, {
    role: 'admin',
    assigned_pilgrimage: pilgrimageId,
  })
  assert.equal(r.status, 200, `ustawienie admina: ${JSON.stringify(r.body)}`)
  return { id: user.id, token }
}

async function fileToken(token) {
  const r = await api('POST', '/api/files/token', token)
  assert.equal(r.status, 200, `token pliku: ${JSON.stringify(r.body)}`)
  return r.body.token
}

// Wspólny świat testu: dwie pielgrzymki, kategoria wspólna i konta.
const su = await superToken(base)
const pgA = await makePilgrimageApi(base, su, { name: 'Pielgrzymka A (nagrania)' })
const pgB = await makePilgrimageApi(base, su, { name: 'Pielgrzymka B (nagrania)' })
const pilgrimA = await createPilgrimUser(su, pgA.id)
const adminA = await createAdminUser(su, pgA.id)
const adminNoPilgrimage = await createAdminUser(su, '')
const pilgrimB = await createPilgrimUser(su, pgB.id)

// Konto techniczne workera konwersji (jak push_worker, S-09): zakładane przez
// entrypoint z PB_MEDIA_WORKER_*; w testach zakładamy je tym samym API.
const WORKER_EMAIL = 'media-worker@example.com'
const WORKER_PASSWORD = 'media-worker-test-12345'
const workerRecord = await api('POST', '/api/collections/media_worker/records', su, {
  email: WORKER_EMAIL,
  password: WORKER_PASSWORD,
  passwordConfirm: WORKER_PASSWORD,
  verified: true,
})
assert.equal(workerRecord.status, 200, `konto media_worker: ${JSON.stringify(workerRecord.body)}`)

const shared = await api('POST', '/api/collections/recording_categories/records', su, {
  name: 'Wspólne',
  sort_order: 0,
})
const rA = await api('POST', '/api/collections/recording_categories/records', su, {
  pilgrimage: pgA.id,
  name: 'Droga Krzyżowa A',
  sort_order: 1,
})
const rB = await api('POST', '/api/collections/recording_categories/records', su, {
  pilgrimage: pgB.id,
  name: 'Droga Krzyżowa B',
  sort_order: 1,
})

const recordingBody = (categoryId, title, status) => ({
  category: categoryId,
  title,
  sort_order: 0,
  duration_s: 0,
  size_bytes: 0,
  status,
})

test('schemat: kolekcje, pola i ochrona pliku źródłowego', async () => {
  const cat = await api('GET', '/api/collections/recording_categories', su)
  assert.equal(cat.status, 200)
  const catFields = cat.body.fields.map((f) => f.name)
  for (const name of ['pilgrimage', 'name', 'description', 'sort_order']) {
    assert.ok(catFields.includes(name), `recording_categories.${name}`)
  }

  const rec = await api('GET', '/api/collections/recordings', su)
  assert.equal(rec.status, 200)
  const recFields = rec.body.fields
  assert.ok(!recFields.some((f) => f.name === 'source'), 'oryginał nie może być polem recordings')
  const status = recFields.find((f) => f.name === 'status')
  assert.deepEqual([...status.values].sort(), ['failed', 'pending', 'processing', 'ready'])
  const audio = recFields.find((f) => f.name === 'audio')
  assert.equal(audio.type, 'file')
  assert.equal(audio.protected, false, 'audio jest publiczne po URL (ADR-0069), dostęp przez reguły listy')

  const src = await api('GET', '/api/collections/recording_sources', su)
  assert.equal(src.status, 200)
  const file = src.body.fields.find((f) => f.name === 'file')
  assert.equal(file.protected, true, 'oryginał musi być chroniony tokenem')
})

test('kategorie: admin zapisuje we własnej pielgrzymce, obcej i pielgrzym nie', async () => {
  const own = await api('POST', '/api/collections/recording_categories/records', adminA.token, {
    pilgrimage: pgA.id,
    name: 'Kategoria admina A',
    sort_order: 2,
  })
  assert.equal(own.status, 200, JSON.stringify(own.body))

  const foreign = await api('POST', '/api/collections/recording_categories/records', adminA.token, {
    pilgrimage: pgB.id,
    name: 'Obca kategoria',
    sort_order: 3,
  })
  assert.ok(foreign.status >= 400, 'admin A nie zapisuje w pielgrzymce B')

  const pilgrimWrite = await api('POST', '/api/collections/recording_categories/records', pilgrimA.token, {
    pilgrimage: pgA.id,
    name: 'Pielgrzym pisze',
    sort_order: 4,
  })
  assert.ok(pilgrimWrite.status >= 400, 'pielgrzym nie zapisuje kategorii')
})

test('kategorie: admin bez pielgrzymki nie dotyka wspólnych ani obcych', async () => {
  const sharedWrite = await api(
    'POST',
    '/api/collections/recording_categories/records',
    adminNoPilgrimage.token,
    { name: 'Wspólna przez admina bez pielgrzymki', sort_order: 5 },
  )
  assert.ok(sharedWrite.status >= 400, 'admin bez pielgrzymki nie tworzy kategorii wspólnej')

  const sharedEdit = await api(
    'PATCH',
    `/api/collections/recording_categories/records/${shared.body.id}`,
    adminNoPilgrimage.token,
    { name: 'Podmiana wspólnej' },
  )
  assert.ok(sharedEdit.status >= 400, 'admin bez pielgrzymki nie edytuje kategorii wspólnej')

  const sharedDelete = await api(
    'DELETE',
    `/api/collections/recording_categories/records/${shared.body.id}`,
    adminNoPilgrimage.token,
  )
  assert.ok(sharedDelete.status >= 400, 'admin bez pielgrzymki nie usuwa kategorii wspólnej')
})

test('kategorie: admin A nie przenosi kategorii do wspólnych ani do pielgrzymki B', async () => {
  const own = await api('POST', '/api/collections/recording_categories/records', adminA.token, {
    pilgrimage: pgA.id,
    name: 'Kategoria do przeniesienia',
    sort_order: 6,
  })
  assert.equal(own.status, 200, JSON.stringify(own.body))

  const toShared = await api(
    'PATCH',
    `/api/collections/recording_categories/records/${own.body.id}`,
    adminA.token,
    { pilgrimage: '' },
  )
  assert.ok(toShared.status >= 400, 'admin A nie robi kategorii wspólnej')

  const toB = await api(
    'PATCH',
    `/api/collections/recording_categories/records/${own.body.id}`,
    adminA.token,
    { pilgrimage: pgB.id },
  )
  assert.ok(toB.status >= 400, 'admin A nie przenosi kategorii do pielgrzymki B')
})

test('nagrania: pielgrzym widzi tylko ready swojej pielgrzymki i wspólne', async () => {
  const readyA = await api(
    'POST',
    '/api/collections/recordings/records',
    su,
    recordingBody(rA.body.id, 'A gotowe', 'ready'),
  )
  const readyShared = await api(
    'POST',
    '/api/collections/recordings/records',
    su,
    recordingBody(shared.body.id, 'Wspólne gotowe', 'ready'),
  )
  const readyB = await api(
    'POST',
    '/api/collections/recordings/records',
    su,
    recordingBody(rB.body.id, 'B gotowe', 'ready'),
  )
  const pendingA = await api(
    'POST',
    '/api/collections/recordings/records',
    su,
    recordingBody(rA.body.id, 'A oczekuje', 'pending'),
  )
  assert.equal(readyA.status, 200)
  assert.equal(readyShared.status, 200)
  assert.equal(readyB.status, 200)
  assert.equal(pendingA.status, 200)
  pendingAId = pendingA.body.id

  const list = await api('GET', '/api/collections/recordings/records?perPage=100', pilgrimA.token)
  assert.equal(list.status, 200)
  const seen = ids(list.body)
  assert.ok(seen.includes(readyA.body.id), 'widzi gotowe nagranie swojej pielgrzymki')
  assert.ok(seen.includes(readyShared.body.id), 'widzi gotowe nagranie wspólne')
  assert.ok(!seen.includes(readyB.body.id), 'nie widzi nagrania innej pielgrzymki')
  assert.ok(!seen.includes(pendingA.body.id), 'nie widzi oczekującego nagrania')

  const viewPending = await api(
    'GET',
    `/api/collections/recordings/records/${pendingA.body.id}`,
    pilgrimA.token,
  )
  assert.equal(viewPending.status, 404)

  const pilgrimBList = await api('GET', '/api/collections/recordings/records?perPage=100', pilgrimB.token)
  assert.ok(!ids(pilgrimBList.body).includes(readyA.body.id), 'pielgrzym B nie widzi nagrania A')

  const anon = await api('GET', '/api/collections/recordings/records?perPage=100', null)
  assert.equal(anon.body?.items?.length ?? 0, 0, 'anonim nie widzi nagrań')
})

test('nagrania: admin widzi oczekujące własnej pielgrzymki i zapisuje tylko tam', async () => {
  const adminList = await api('GET', '/api/collections/recordings/records?perPage=100', adminA.token)
  assert.ok(ids(adminList.body).includes(pendingAId), 'admin widzi oczekujące swojej pielgrzymki')

  const foreignCreate = await api(
    'POST',
    '/api/collections/recordings/records',
    adminA.token,
    recordingBody(rB.body.id, 'Obce nagranie', 'pending'),
  )
  assert.ok(foreignCreate.status >= 400, 'admin A nie dodaje nagrania do kategorii B')

  const ownCreate = await api(
    'POST',
    '/api/collections/recordings/records',
    adminA.token,
    recordingBody(rA.body.id, 'Nowe nagranie admina', 'pending'),
  )
  assert.equal(ownCreate.status, 200, JSON.stringify(ownCreate.body))

  const pilgrimWrite = await api(
    'PATCH',
    `/api/collections/recordings/records/${ownCreate.body.id}`,
    pilgrimA.token,
    { title: 'pielgrzym zmienia' },
  )
  assert.ok(pilgrimWrite.status >= 400, 'pielgrzym nie zmienia nagrania')

  // Przeniesienie do cudzej kategorii przez update też musi być zablokowane.
  const moveForeign = await api(
    'PATCH',
    `/api/collections/recordings/records/${ownCreate.body.id}`,
    adminA.token,
    { category: rB.body.id },
  )
  assert.ok(moveForeign.status >= 400, 'admin A nie przenosi nagrania do kategorii B')
  const stillOwn = await api('GET', `/api/collections/recordings/records/${ownCreate.body.id}`, su)
  assert.equal(stillOwn.body.category, rA.body.id, 'nieudane przeniesienie nie zmienia kategorii')
})

test('kategorie wspólne: superadmin aplikacji tworzy je i edytuje (hook nie blokuje)', async () => {
  const { user, token } = await loginAs(base, `rec-super-${uid()}@example.com`)
  const promoted = await api('PATCH', `/api/collections/users/records/${user.id}`, su, {
    role: 'admin',
    is_superadmin: true,
  })
  assert.equal(promoted.status, 200, `awans superadmina: ${JSON.stringify(promoted.body)}`)

  const category = await api('POST', '/api/collections/recording_categories/records', token, {
    name: 'Wspólna superadmina',
    sort_order: 6,
  })
  assert.equal(category.status, 200, `kategoria wspólna: ${JSON.stringify(category.body)}`)

  const recording = await api(
    'POST',
    '/api/collections/recordings/records',
    token,
    recordingBody(category.body.id, 'Wspólne superadmina', 'pending'),
  )
  assert.equal(recording.status, 200, `nagranie wspólne: ${JSON.stringify(recording.body)}`)

  const renamed = await api('PATCH', `/api/collections/recordings/records/${recording.body.id}`, token, {
    title: 'Wspólne superadmina 2',
  })
  assert.equal(renamed.status, 200, `edycja wspólnego nagrania: ${JSON.stringify(renamed.body)}`)
})

test('źródło: tylko admin pielgrzymki i konto workera; plik nie do pobrania przez pielgrzyma', async () => {
  const rec = await api(
    'POST',
    '/api/collections/recordings/records',
    adminA.token,
    recordingBody(rA.body.id, 'Źródło testowe', 'pending'),
  )
  assert.equal(rec.status, 200)

  const form = new FormData()
  form.append('recording', rec.body.id)
  form.append('file', new Blob([wavBytes(1)], { type: 'audio/wav' }), 'stacja-1.wav')
  const created = await api('POST', '/api/collections/recording_sources/records', adminA.token, form, {
    form: true,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const srcId = created.body.id
  const fileName = created.body.file

  // Admin A nie dołącza oryginału do nagrania z cudzej pielgrzymki.
  const foreignRec = await api(
    'POST',
    '/api/collections/recordings/records',
    su,
    recordingBody(rB.body.id, 'Obce źródło', 'pending'),
  )
  assert.equal(foreignRec.status, 200)
  const foreignForm = new FormData()
  foreignForm.append('recording', foreignRec.body.id)
  foreignForm.append('file', new Blob([wavBytes(1)], { type: 'audio/wav' }), 'obce.wav')
  const foreignSrc = await api(
    'POST',
    '/api/collections/recording_sources/records',
    adminA.token,
    foreignForm,
    {
      form: true,
    },
  )
  assert.ok(foreignSrc.status >= 400, 'admin A nie dołącza oryginału do nagrania B')

  const adminList = await api('GET', '/api/collections/recording_sources/records', adminA.token)
  assert.ok(ids(adminList.body).includes(srcId), 'admin widzi swój oryginał')

  const pilgrimList = await api('GET', '/api/collections/recording_sources/records', pilgrimA.token)
  assert.equal(pilgrimList.body?.items?.length ?? 0, 0, 'pielgrzym nie widzi oryginałów')

  const pilgrimToken = await fileToken(pilgrimA.token)
  const pilgrimFile = await fetch(
    `${base}/api/files/recording_sources/${srcId}/${fileName}?token=${pilgrimToken}`,
  )
  assert.ok(pilgrimFile.status >= 400, `pielgrzym nie pobiera oryginału (dostał ${pilgrimFile.status})`)

  const adminToken = await fileToken(adminA.token)
  const adminFile = await fetch(
    `${base}/api/files/recording_sources/${srcId}/${fileName}?token=${adminToken}`,
  )
  assert.equal(adminFile.status, 200, 'admin pobiera oryginał')

  const workerAuth = await api('POST', '/api/collections/media_worker/auth-with-password', null, {
    identity: WORKER_EMAIL,
    password: WORKER_PASSWORD,
  })
  assert.equal(workerAuth.status, 200, 'konto media_worker loguje się')
  const worker = workerAuth.body.token

  const workerPending = await api(
    'GET',
    '/api/collections/recordings/records?perPage=100&filter=status="pending"',
    worker,
  )
  assert.equal(workerPending.status, 200)
  assert.ok(ids(workerPending.body).includes(rec.body.id), 'worker widzi oczekujące')

  const workerUpdate = await api('PATCH', `/api/collections/recordings/records/${rec.body.id}`, worker, {
    status: 'processing',
  })
  assert.equal(workerUpdate.status, 200, 'worker zmienia status')

  const workerSources = await api('GET', '/api/collections/recording_sources/records', worker)
  assert.ok(ids(workerSources.body).includes(srcId), 'worker widzi oryginał do konwersji')

  const workerToken = await fileToken(worker)
  const workerFile = await fetch(
    `${base}/api/files/recording_sources/${srcId}/${fileName}?token=${workerToken}`,
  )
  assert.equal(workerFile.status, 200, 'worker pobiera oryginał')

  const workerOutbox = await api('GET', '/api/collections/push_outbox/records', worker)
  assert.equal(workerOutbox.body?.items?.length ?? 0, 0, 'worker nie czyta kolejki push')

  const workerCategory = await api('POST', '/api/collections/recording_categories/records', worker, {
    pilgrimage: pgA.id,
    name: 'Worker pisze kategorię',
    sort_order: 9,
  })
  assert.ok(workerCategory.status >= 400, 'worker nie zakłada kategorii')

  const del = await api('DELETE', `/api/collections/recordings/records/${rec.body.id}`, adminA.token)
  assert.equal(del.status, 204, 'admin kasuje nagranie')
  const orphan = await api(
    'GET',
    `/api/collections/recording_sources/records?filter=recording="${rec.body.id}"`,
    su,
  )
  assert.equal(orphan.body?.items?.length ?? 0, 0, 'kasowanie nagrania usuwa oryginał')
})

test('usunięcie pielgrzymki z kategoriami nagrań jest zablokowane', async () => {
  const r = await api('DELETE', `/api/collections/pilgrimages/records/${pgB.id}`, su)
  assert.ok(r.status >= 400, 'pielgrzymka z kategoriami nie może zniknąć po cichu')
})
