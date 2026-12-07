// Proces roboczy konwersji nagrań (ADR-0065) na prawdziwym PocketBase 0.40.5.
//
// Przepływ jak w produkcji: admin wgrywa oryginał (pending), konto `media_worker`
// pobiera go przez token, konwertuje ffmpeg i zapisuje audio + status `ready`.
// Błędny plik kończy się `failed` z komunikatem. Nagranie zostawione w `processing`
// (restart w trakcie) wraca do `pending` i zostaje przerobione.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'
import { createPbClient, runOnce, recoverStuck } from '../../apps/media-worker/src/worker.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8126,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1052',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
  },
})
after(() => cleanup())
const sink = await startSink(1052)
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
    // brak ciała
  }
  return { status: r.status, body: data }
}

// Nagłówek WAV (8 kHz, mono, 16 bit) z ciszą o podanej długości.
function wavBytes(seconds) {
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

// Plik z poprawnym nagłówkiem RIFF/WAVE, ale zepsutą treścią: PocketBase go przyjmuje,
// ffmpeg nie potrafi przekonwertować.
function brokenWavBytes() {
  const junk = Buffer.alloc(200, 0x7f)
  const head = Buffer.alloc(12)
  head.write('RIFF', 0)
  head.writeUInt32LE(200, 4)
  head.write('WAVE', 8)
  return Buffer.concat([head, junk])
}

async function createAdminUser(su, pilgrimageId) {
  const { user, token } = await loginAs(base, `worker-admin-${uid()}@example.com`)
  const r = await api('PATCH', `/api/collections/users/records/${user.id}`, su, {
    role: 'admin',
    assigned_pilgrimage: pilgrimageId,
  })
  assert.equal(r.status, 200, `ustawienie admina: ${JSON.stringify(r.body)}`)
  return { id: user.id, token }
}

async function createPilgrimUser(su, pilgrimageId) {
  const { user, token } = await loginAs(base, `worker-pilgrim-${uid()}@example.com`)
  const r = await api('PATCH', `/api/collections/users/records/${user.id}`, su, {
    role: 'user',
    assigned_pilgrimage: pilgrimageId,
  })
  assert.equal(r.status, 200, `ustawienie pielgrzyma: ${JSON.stringify(r.body)}`)
  return { id: user.id, token }
}

async function addRecording(adminToken, categoryId, title, sourceBytes, sourceName) {
  const rec = await api('POST', '/api/collections/recordings/records', adminToken, {
    category: categoryId,
    title,
    sort_order: 0,
    duration_s: 0,
    size_bytes: 0,
    status: 'pending',
  })
  assert.equal(rec.status, 200, JSON.stringify(rec.body))
  const form = new FormData()
  form.append('recording', rec.body.id)
  form.append('file', new Blob([sourceBytes], { type: 'audio/wav' }), sourceName)
  const src = await api('POST', '/api/collections/recording_sources/records', adminToken, form, {
    form: true,
  })
  assert.equal(src.status, 200, `źródło: ${JSON.stringify(src.body)}`)
  return rec.body.id
}

const WORKER_EMAIL = 'media-worker-int@example.com'
const WORKER_PASSWORD = 'media-worker-int-12345'

const su = await superToken(base)
const workerRecord = await api('POST', '/api/collections/media_worker/records', su, {
  email: WORKER_EMAIL,
  password: WORKER_PASSWORD,
  passwordConfirm: WORKER_PASSWORD,
  verified: true,
})
assert.equal(workerRecord.status, 200, JSON.stringify(workerRecord.body))

const pg = await makePilgrimageApi(base, su, { name: 'Pielgrzymka konwersji' })
const admin = await createAdminUser(su, pg.id)
const pilgrim = await createPilgrimUser(su, pg.id)
const category = await api('POST', '/api/collections/recording_categories/records', admin.token, {
  pilgrimage: pg.id,
  name: 'Stacje testowe',
  sort_order: 1,
})
assert.equal(category.status, 200, JSON.stringify(category.body))

const worker = createPbClient({ baseUrl: base })
await worker.login(WORKER_EMAIL, WORKER_PASSWORD)

const fetchRecord = (id) => api('GET', `/api/collections/recordings/records/${id}`, su)

test('konwersja: oryginał pending → ready z audio, czasem i rozmiarem; pielgrzym odtwarza przez Range', async () => {
  const id = await addRecording(admin.token, category.body.id, 'Stacja I', wavBytes(2), 'stacja-1.wav')

  const summary = await runOnce(worker, { workDir: process.env.TMPDIR || undefined })
  assert.ok(summary.processed >= 1, `worker przetworzył nagranie (${JSON.stringify(summary)})`)

  const rec = await fetchRecord(id)
  assert.equal(rec.body.status, 'ready', `status: ${rec.body.status}, błąd: ${rec.body.error}`)
  assert.ok(rec.body.audio, 'zapisano plik audio')
  assert.ok(rec.body.duration_s >= 1.5 && rec.body.duration_s <= 2.5, `czas ${rec.body.duration_s}`)
  assert.ok(rec.body.size_bytes > 0, 'rozmiar zapisany')

  const seen = await api('GET', `/api/collections/recordings/records/${id}`, pilgrim.token)
  assert.equal(seen.status, 200, 'pielgrzym widzi gotowe nagranie swojej pielgrzymki')

  const audioUrl = `${base}/api/files/recordings/${id}/${rec.body.audio}`
  const range = await fetch(audioUrl, { headers: { Range: 'bytes=0-99' } })
  assert.equal(range.status, 206, 'odtwarzanie wymaga odpowiedzi 206 na Range')
  assert.equal((await range.arrayBuffer()).byteLength, 100)

  // ADR-0065 pkt 9: wynik jest publiczny po URL (bez tokenu), świadomy kompromis.
  const publicAudio = await fetch(audioUrl)
  assert.equal(publicAudio.status, 200, 'audio wynikowe jest publiczne po URL')
  assert.ok((await publicAudio.arrayBuffer()).byteLength > 0)
})

test('błąd: uszkodzony oryginał kończy się failed z komunikatem, bez audio', async () => {
  const id = await addRecording(
    admin.token,
    category.body.id,
    'Stacja uszkodzona',
    brokenWavBytes(),
    'zepsuta.wav',
  )

  const summary = await runOnce(worker, { workDir: process.env.TMPDIR || undefined })
  assert.ok(summary.failed >= 1, `worker zgłosił błąd (${JSON.stringify(summary)})`)

  const rec = await fetchRecord(id)
  assert.equal(rec.body.status, 'failed')
  assert.ok(rec.body.error && rec.body.error.length > 0, 'komunikat błędu zapisany')
  assert.equal(rec.body.audio, '', 'brak audio po błędzie')
})

test('restart: nagranie zostawione w processing wraca do pending i zostaje przerobione', async () => {
  const id = await addRecording(
    admin.token,
    category.body.id,
    'Stacja po restarcie',
    wavBytes(1),
    'po-restarcie.wav',
  )
  const stuck = await api('PATCH', `/api/collections/recordings/records/${id}`, su, { status: 'processing' })
  assert.equal(stuck.status, 200)

  const reset = await recoverStuck(worker)
  assert.ok(reset >= 1, `zresetowano ${reset} nagrań`)

  await runOnce(worker, { workDir: process.env.TMPDIR || undefined })
  const rec = await fetchRecord(id)
  assert.equal(rec.body.status, 'ready', `po restarcie: ${rec.body.status}, błąd: ${rec.body.error}`)
})
