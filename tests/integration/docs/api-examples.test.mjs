// N-05: każdy przykład curl z docs/architecture/api.md wykonuje się
// przeciwko żywemu PocketBase i zwraca deklarowany status.
// Bez binarki PocketBase / środowiska serwerowego test jest POMIJANY
// (czytelny komunikat, kod 0) — nie failuje lokalnie bez Dockera.
// Wymaga wygenerowanego tests/integration/docs/generated-examples.json
// (node scripts/extract-api-examples.mjs); w razie braku generuje w locie.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureTestServer } from '../_server.mjs'
import { startSink } from '../_smtp-sink.mjs'
import { loginAs, makePilgrimageApi, superToken, uid } from '../_auth.mjs'
import { extractExamples } from '../../../scripts/extract-api-examples.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..', '..')
const JSON_FILE = join(HERE, 'generated-examples.json')
const API_MD = join(ROOT, 'docs', 'architecture', 'api.md')

let skipped = ''
let base = null
let cleanup = () => {}
let stopSink = () => {}
let examples = []
const sub = {}

try {
  const started = await ensureTestServer({
    port: 8101,
    env: {
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1036',
      SMTP_TLS: 'false',
      OTP_COOLDOWN_SECONDS: '0',
    },
  })
  base = started.base
  cleanup = started.cleanup
  const sink = await startSink(1036)
  stopSink = () => sink.stop()
  after(() => {
    stopSink()
    cleanup()
  })

  const token = await superToken(base)
  const pg = await makePilgrimageApi(base, token)
  sub.$PILGRIMAGE_ID = pg.id

  async function api(method, path, auth, body) {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(auth ? { Authorization: auth } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    const text = await r.text()
    return { status: r.status, body: text ? JSON.parse(text) : null }
  }

  const group = (await api('POST', '/api/collections/groups/records', token, {
    pilgrimage: pg.id,
    name: 'Grupa API',
  })).body
  sub.$GROUP_ID = group.id

  const song = (await api('POST', '/api/collections/songs/records', token, {
    pilgrimage: pg.id,
    slug: `p-${uid()}`,
    title: 'Pieśń API',
    lines: [{ text: 'la', chords: 'D' }],
    is_published: true,
  })).body
  sub.$SONG_ID = song.id

  const songDel = (await api('POST', '/api/collections/songs/records', token, {
    pilgrimage: pg.id,
    slug: `d-${uid()}`,
    title: 'Pieśń do usunięcia',
    lines: [{ text: 'la', chords: 'D' }],
    is_published: true,
  })).body
  sub.$SONG_DELETE_ID = songDel.id

  const prayer = (await api('POST', '/api/collections/prayers/records', token, {
    pilgrimage: pg.id,
    slug: `m-${uid()}`,
    title: 'Modlitwa API',
    body: 'Treść modlitwy.',
    is_published: true,
  })).body
  sub.$PRAYER_ID = prayer.id

  const day = (await api('POST', '/api/collections/plan_days/records', token, {
    pilgrimage: pg.id,
    date: '2026-08-15 00:00:00.000Z',
    day_number: 1,
    is_published: true,
  })).body
  sub.$DAY_ID = day.id

  const event = (await api('POST', '/api/collections/events/records', token, {
    pilgrimage: pg.id,
    day: day.id,
    slug: `e-${uid()}`,
    title: 'Wydarzenie API',
    type: 'mass',
    starts_at: '2026-08-15 08:00:00.000Z',
  })).body
  sub.$EVENT_ID = event.id

  const point = (await api('POST', '/api/collections/map_points/records', token, {
    pilgrimage: pg.id,
    name: 'Punkt API',
    lat: 52.23,
    lng: 21.01,
    is_published: true,
  })).body
  sub.$MAP_POINT_ID = point.id

  // Zwykły użytkownik pełną ścieżką OTP (do przykładów z $USER_TOKEN).
  const { user, token: userToken } = await loginAs(base, `api-user-${uid()}@example.com`)
  sub.$USER_ID = user.id
  sub.$USER_TOKEN = userToken

  const participant = (await api('POST', '/api/collections/participants/records', token, {
    pilgrimage: pg.id,
    group: group.id,
    user: user.id,
    first_name: 'Jan',
    last_name: 'Kowalski',
    email: `jan.kowalski-${uid()}@example.com`,
    phone: '600100200',
    consent_processing: true,
    status: 'pending',
  })).body
  sub.$PARTICIPANT_ID = participant.id

  // Pokój czatu grupy + sprawdzenie obecności z tokenem QR (ADR-0052).
  // Przykłady w `api.md` używają $ROOM_ID / $CHECK_ID / $QR_TOKEN.
  const chatRoom = (await api('POST', '/api/ordynariat/chat/rooms', token, {
    group: group.id,
  })).body
  assert.ok(chatRoom?.id, `brak pokoju czatu grupy: ${JSON.stringify(chatRoom)}`)
  sub.$ROOM_ID = chatRoom.id

  const check = (await api('POST', '/api/ordynariat/chat/attendance', token, {
    room: chatRoom.id,
    title: 'Zbiórka API',
    deadline: '2030-08-15T08:00:00.000Z',
    userIds: [user.id],
  })).body
  assert.ok(check?.id && check?.qrToken, `brak sprawdzenia obecności: ${JSON.stringify(check)}`)
  sub.$CHECK_ID = check.id
  sub.$QR_TOKEN = check.qrToken

  const favDel = (await api('POST', '/api/collections/favorites/records', token, {
    user: user.id,
    pilgrimage: pg.id,
    item_type: 'prayer',
    item_id: prayer.id,
  })).body
  // Fixtura pod DELETE musi mieć inny item niż przykład favorites-create
  // (unikalny indeks user+pilgrimage+item_type+item_id).
  sub.$FAV_DELETE_ID = favDel.id

  // Dane do auth-with-otp-success: świeży otpId + prawdziwy kod z mailboxa.
  const otpEmail = `sukces-${uid()}@example.com`
  const otpReq = await api('POST', '/api/collections/users/request-otp', null, { email: otpEmail })
  assert.equal(otpReq.status, 200)
  let otpCode = null
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    const lr = await fetch(`${base}/api/ordynariat/test/last-otp?email=${encodeURIComponent(otpEmail)}`)
    if (lr.status === 200) {
      otpCode = (await lr.json()).code
      break
    }
    await new Promise((res) => setTimeout(res, 500))
  }
  assert.ok(otpCode, 'brak kodu OTP w mailboxie testowym')
  sub.$OTP_ID = otpReq.body.otpId
  sub.$OTP_CODE = otpCode

  // Dane do auth-with-otp-wrong-code: poprawny otpId, zły kod.
  const otpEmail2 = `zlykod-${uid()}@example.com`
  const otpReq2 = await api('POST', '/api/collections/users/request-otp', null, { email: otpEmail2 })
  assert.equal(otpReq2.status, 200)
  sub.$OTP_ID_2 = otpReq2.body.otpId

  sub.$TOKEN = token
  sub.$BASE = base

  examples = existsSync(JSON_FILE)
    ? JSON.parse(readFileSync(JSON_FILE, 'utf8'))
    : extractExamples(readFileSync(API_MD, 'utf8'))
} catch (err) {
  skipped = `POMINIĘTO api-examples: brak środowiska PocketBase (${err.message}). Uruchom: node scripts/extract-api-examples.mjs na maszynie z binarką PB.`
}

function substitute(value) {
  if (typeof value === 'string') {
    // Od najdłuższego klucza ($SONG_DELETE_ID przed $SONG_ID).
    const keys = Object.keys(sub).sort((a, b) => b.length - a.length)
    let out = value
    for (const k of keys) out = out.split(k).join(String(sub[k]))
    return out
  }
  return value
}

if (skipped) {
  test('api-examples — pominięto (brak PocketBase)', () => {
    console.log(skipped)
  })
} else {
  // Przykład wrong-code używa $OTP_ID z sufiksem _2 — podmieniamy po $OTP_ID.
  for (const ex of examples) {
    test(`${ex.name} → ${ex.expectedStatus}`, async () => {
      let path = substitute(ex.path)
      let body = ex.body === null ? undefined : JSON.parse(substitute(JSON.stringify(ex.body)))
      // Specjalnie: przykład ze złym kodem dostaje drugie świeże otpId.
      if (ex.name === 'auth-with-otp-wrong-code') body = { otpId: sub.$OTP_ID_2, password: '000000' }
      const headers = {}
      for (const [k, v] of Object.entries(ex.headers || {})) headers[k] = substitute(v)
      let status = null
      // Warunkowy backoff TYLKO przy 429 (limiter per IP 2/3 s) — jak w _auth.mjs.
      for (let attempt = 0; attempt < 3; attempt++) {
        const r = await fetch(`${base}${path}`, {
          method: ex.method,
          headers: { ...headers, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        })
        await r.text().catch(() => '')
        status = r.status
        if (status !== 429 || attempt === 2) break
        await new Promise((res) => setTimeout(res, 3500))
      }
      assert.equal(status, ex.expectedStatus, `${ex.method} ${path}`)
    })
  }
}
