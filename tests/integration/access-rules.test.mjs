// B-06: reguły dostępu — użytkownik A nie widzi danych użytkownika B
// ani danych innej pielgrzymki; admin widzi obie; anonim nie widzi nic.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from './_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8098,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1030',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
  },
})
after(() => cleanup())
const sink = await startSink(1030)
after(() => sink.stop())

const json = (token, extra = {}) => ({
  ...(token ? { Authorization: token } : {}),
  'Content-Type': 'application/json',
  ...extra,
})

async function api(method, path, token, body) {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: json(token),
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  let data = null
  try {
    data = await r.json()
  } catch {
    // brak ciała (np. 204)
  }
  return { status: r.status, body: data }
}

const partPayload = (userId, pgId, extra = {}) => ({
  user: userId,
  pilgrimage: pgId,
  first_name: 'Jan',
  last_name: 'Kowalski',
  email: `p-${uid()}@example.com`,
  phone: '600100200',
  military_unit: '1 Brygada Pancerna',
  rank: 'kapral',
  position: 'dowódca drużyny',
  consent_processing: true,
  consent_image: true,
  status: 'pending',
  ...extra,
})

const provenance = {
  author_text: 'Autor testowy',
  author_music: 'melodia tradycyjna',
  death_dates: 'tekst: Autor testowy (zm. 1900); melodia: tradycyjna (wyd. 1900)',
  source_name: 'Testowe źródło',
  source_url: 'https://example.org/zrodlo',
  source_page: 's. 1',
  source_accessed_at: '2026-10-25 00:00:00.000Z',
  license_status: 'public_domain',
  verified_at: '2026-10-25 00:00:00.000Z',
  verified_by: 'recenzent-testowy',
  verification_note: 'Test bramki publikacji.',
}

const songPayload = (pgId, extra = {}) => ({
  pilgrimage: pgId,
  slug: `s-${uid()}`,
  title: 'Pieśń testowa',
  lines: [{ text: 'la la', chords: 'D G' }],
  is_published: true,
  ...provenance,
  ...extra,
})

const prayerPayload = (pgId, extra = {}) => ({
  pilgrimage: pgId,
  slug: `p-${uid()}`,
  title: 'Modlitwa testowa',
  body: 'Panie, przyjmij tę modlitwę.',
  is_published: true,
  ...provenance,
  ...extra,
})

let su
let pgA
let pgB
let a1
let a2
let b1
let admin
let pa1
let pa2
let pb1
let songA
let songB

async function adminLogin() {
  const admEmail = `acc-adm-${uid()}@example.com`
  const first = await loginAs(base, admEmail)
  const promo = await api('PATCH', `/api/collections/users/records/${first.user.id}`, su, {
    role: 'admin',
    assigned_pilgrimage: pgA.id,
  })
  assert.equal(promo.status, 200)
  // Bez reloginu: reguły (@request.auth.role) czytają świeży rekord z bazy,
  // więc token z pierwszego logowania widzi już rolę admin (zweryfikowane
  // w teście: auth-refresh zwraca role=admin, lista participants daje 200).
  // Ponowny request-otp nie wysyła nowego maila, gdy ważny OTP istnieje.
  return first
}

async function setup() {
  if (pgA) return
  su = await superToken(base)
  pgA = await makePilgrimageApi(base, su)
  pgB = await makePilgrimageApi(base, su, { status: 'draft', enrollment_open: false })
  a1 = await loginAs(base, `acc-a1-${uid()}@example.com`)
  a2 = await loginAs(base, `acc-a2-${uid()}@example.com`)
  b1 = await loginAs(base, `acc-b1-${uid()}@example.com`)
  // ADR-0026: użytkownik widzi treść wyłącznie po przypisaniu do pielgrzymki.
  for (const [account, pilgrimageId] of [
    [a1, pgA.id],
    [a2, pgA.id],
    [b1, pgB.id],
  ]) {
    const assigned = await api('PATCH', `/api/collections/users/records/${account.user.id}`, su, {
      assigned_pilgrimage: pilgrimageId,
    })
    assert.equal(assigned.status, 200, `przypisanie konta: ${JSON.stringify(assigned.body)}`)
  }
  admin = await adminLogin()
  pa1 = (await api('POST', '/api/collections/participants/records', su, partPayload(a1.user.id, pgA.id))).body
  pa2 = (await api('POST', '/api/collections/participants/records', su, partPayload(a2.user.id, pgA.id))).body
  pb1 = (await api('POST', '/api/collections/participants/records', su, partPayload(b1.user.id, pgB.id))).body
  songA = (await api('POST', '/api/collections/songs/records', su, songPayload(pgA.id))).body
  songB = (await api('POST', '/api/collections/songs/records', su, songPayload(pgB.id))).body
  assert.ok(pa1?.id && pa2?.id && pb1?.id && songA?.id && songB?.id, 'setup: rekordy muszą powstać')
}

const ids = (listBody) => (listBody?.items || []).map((i) => i.id)

test('participants — user widzi tylko własny rekord (B-06)', async () => {
  await setup()
  const r = await api('GET', '/api/collections/participants/records?perPage=100', a1.token)
  assert.equal(r.status, 200)
  assert.deepEqual(ids(r.body), [pa1.id])
})

test('participants — NEGATYWNY: odczyt cudzego rekordu (B-06)', async () => {
  await setup()
  const r = await api('GET', `/api/collections/participants/records/${pa2.id}`, a1.token)
  assert.ok([403, 404].includes(r.status), `oczekiwano 403/404, jest ${r.status}`)
  assert.ok(!JSON.stringify(r.body || {}).includes('Kowalski'), 'wyciek treści cudzego rekordu')
})

test('participants — NEGATYWNY: filtr na obcą pielgrzymkę daje pusto (B-06)', async () => {
  await setup()
  const r = await api(
    'GET',
    `/api/collections/participants/records?filter=${encodeURIComponent(`pilgrimage='${pgB.id}'`)}`,
    a1.token,
  )
  if (r.status === 200) assert.deepEqual(ids(r.body), [])
  else assert.ok([403, 404].includes(r.status), `oczekiwano pustej listy albo 403/404, jest ${r.status}`)
})

test('participants — NEGATYWNY: zapis z cudzym user odrzucony (B-06)', async () => {
  await setup()
  const r = await api(
    'POST',
    '/api/collections/participants/records',
    a1.token,
    partPayload(a2.user.id, pgA.id),
  )
  assert.ok([400, 403].includes(r.status), `oczekiwano 400/403, jest ${r.status}`)
})

test('songs — user widzi opublikowane ze swojej pielgrzymki (B-06)', async () => {
  await setup()
  const r = await api('GET', '/api/collections/songs/records?perPage=100', a1.token)
  assert.equal(r.status, 200)
  assert.ok(ids(r.body).includes(songA.id), 'brak własnej pieśni na liście')
})

test('songs — unknown z kompletnym źródłem przechodzi bramkę (ADR-0022)', async () => {
  await setup()
  const created = await api(
    'POST',
    '/api/collections/songs/records',
    su,
    songPayload(pgA.id, { license_status: 'unknown' }),
  )
  assert.equal(created.status, 200)
  const list = await api('GET', '/api/collections/songs/records?perPage=100', a1.token)
  assert.equal(list.status, 200)
  assert.ok(ids(list.body).includes(created.body.id), 'pieśń unknown nie przeszła bramki')
})

test('songs — brak death_dates nie blokuje publikacji (ADR-0022)', async () => {
  await setup()
  const created = await api(
    'POST',
    '/api/collections/songs/records',
    su,
    songPayload(pgA.id, { death_dates: '' }),
  )
  assert.equal(created.status, 200)
  const list = await api('GET', '/api/collections/songs/records?perPage=100', a1.token)
  assert.equal(list.status, 200)
  assert.ok(ids(list.body).includes(created.body.id), 'pieśń bez death_dates nie przeszła bramki')
})

test('prayers — user widzi opublikowaną modlitwę z proweniencją (ADR-0018)', async () => {
  await setup()
  const created = await api('POST', '/api/collections/prayers/records', su, prayerPayload(pgA.id))
  assert.equal(created.status, 200)
  const list = await api('GET', '/api/collections/prayers/records?perPage=100', a1.token)
  assert.equal(list.status, 200)
  assert.ok(ids(list.body).includes(created.body.id), 'brak modlitwy na liście')
})

test('prayers — unknown z kompletnym źródłem przechodzi bramkę (ADR-0022)', async () => {
  await setup()
  const created = await api(
    'POST',
    '/api/collections/prayers/records',
    su,
    prayerPayload(pgA.id, { license_status: 'unknown' }),
  )
  assert.equal(created.status, 200)
  const list = await api('GET', '/api/collections/prayers/records?perPage=100', a1.token)
  assert.equal(list.status, 200)
  assert.ok(ids(list.body).includes(created.body.id), 'modlitwa unknown nie przeszła bramki')
})

test('songs — NEGATYWNY: brak verified_by blokuje publikację (ADR-0022)', async () => {
  await setup()
  const created = await api(
    'POST',
    '/api/collections/songs/records',
    su,
    songPayload(pgA.id, { verified_by: '' }),
  )
  assert.equal(created.status, 200)
  const list = await api('GET', '/api/collections/songs/records?perPage=100', a1.token)
  assert.equal(list.status, 200)
  assert.equal(ids(list.body).includes(created.body.id), false, 'pieśń bez verified_by wyciekła')
})

test('prayers — NEGATYWNY: brak source_name blokuje publikację (ADR-0022)', async () => {
  await setup()
  const created = await api(
    'POST',
    '/api/collections/prayers/records',
    su,
    prayerPayload(pgA.id, { source_name: '' }),
  )
  assert.equal(created.status, 200)
  const list = await api('GET', '/api/collections/prayers/records?perPage=100', a1.token)
  assert.equal(list.status, 200)
  assert.equal(ids(list.body).includes(created.body.id), false, 'modlitwa bez źródła wyciekła')
})

test('songs — NEGATYWNY: treści draftu niewidoczne (B-06)', async () => {
  await setup()
  const list = await api(
    'GET',
    `/api/collections/songs/records?filter=${encodeURIComponent(`pilgrimage='${pgB.id}'`)}`,
    a1.token,
  )
  if (list.status === 200) assert.ok(!ids(list.body).includes(songB.id), 'pieśń z draftu wyciekła')
  else assert.ok([403, 404].includes(list.status))
  const view = await api('GET', `/api/collections/songs/records/${songB.id}`, a1.token)
  assert.ok([403, 404].includes(view.status), `oczekiwano 403/404, jest ${view.status}`)
})

test('songs — NEGATYWNY: zapis treści przez usera odrzucony (B-06)', async () => {
  await setup()
  const r = await api('POST', '/api/collections/songs/records', a1.token, songPayload(pgA.id))
  assert.ok([400, 403, 404].includes(r.status), `oczekiwano odrzucenia, jest ${r.status}`)
})

test('access_logs — NEGATYWNY: user nie widzi i nie zapisze (B-06)', async () => {
  await setup()
  const list = await api('GET', '/api/collections/access_logs/records?perPage=10', a1.token)
  if (list.status === 200) assert.deepEqual(ids(list.body), [])
  else assert.ok([403, 404].includes(list.status))
  const create = await api('POST', '/api/collections/access_logs/records', a1.token, {
    action: 'list_participants',
  })
  assert.ok([400, 403, 404].includes(create.status), `oczekiwano odrzucenia, jest ${create.status}`)
})

test('anon — NEGATYWNY: bez tokenu zero danych osobowych (B-06)', async () => {
  await setup()
  for (const c of ['participants', 'users', 'favorites', 'user_points', 'access_logs', 'email_messages']) {
    const r = await api('GET', `/api/collections/${c}/records?perPage=5`, null)
    if (r.status === 200) assert.deepEqual(ids(r.body), [], `${c}: anonim widzi rekordy`)
    else assert.ok([401, 403, 404].includes(r.status), `${c}: nieoczekiwany status ${r.status}`)
  }
})

test('admin — widzi rekordy tylko własnej pielgrzymki (ADR-0026)', async () => {
  await setup()
  const parts = await api('GET', '/api/collections/participants/records?perPage=100', admin.token)
  assert.equal(parts.status, 200)
  for (const id of [pa1.id, pa2.id]) {
    assert.ok(ids(parts.body).includes(id), `admin nie widzi ${id}`)
  }
  assert.equal(ids(parts.body).includes(pb1.id), false, 'admin widzi uczestnika obcej pielgrzymki')
  const songs = await api('GET', '/api/collections/songs/records?perPage=100', admin.token)
  assert.equal(songs.status, 200)
  assert.ok(ids(songs.body).includes(songA.id), 'admin nie widzi treści własnej pielgrzymki')
  assert.equal(ids(songs.body).includes(songB.id), false, 'admin widzi treść obcej pielgrzymki')
})

test('songs i prayers — anonim widzi opublikowane treści (ADR-0027)', async () => {
  await setup()
  const songList = await api('GET', '/api/collections/songs/records?perPage=100', null)
  assert.equal(songList.status, 200)
  assert.ok(ids(songList.body).includes(songA.id), 'brak publicznej pieśni')
  assert.equal(ids(songList.body).includes(songB.id), false, 'pieśń szkicu wyciekła')

  const prayer = await api('POST', '/api/collections/prayers/records', su, prayerPayload(pgA.id))
  assert.equal(prayer.status, 200)
  const publicPrayers = await api('GET', '/api/collections/prayers/records?perPage=100', null)
  assert.equal(publicPrayers.status, 200)
  assert.ok(ids(publicPrayers.body).includes(prayer.body.id), 'brak publicznej modlitwy')

  const draftPrayer = await api('POST', '/api/collections/prayers/records', su, prayerPayload(pgB.id))
  assert.equal(draftPrayer.status, 200)
  const afterDraft = await api('GET', '/api/collections/prayers/records?perPage=100', null)
  assert.equal(ids(afterDraft.body).includes(draftPrayer.body.id), false, 'modlitwa szkicu wyciekła')
})

const subPayload = (userId, extra = {}) => ({
  user: userId,
  endpoint: `https://fcm.googleapis.com/fcm/send/${uid()}`,
  p256dh: 'BPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq3xPq',
  auth: 'k7Qm2k7Qm2k7Qm2k7Qm2xY',
  ...extra,
})

test('push_subscriptions — user tworzy, widzi i usuwa własną (C-03)', async () => {
  await setup()
  const created = await api(
    'POST',
    '/api/collections/push_subscriptions/records',
    a1.token,
    subPayload(a1.user.id),
  )
  assert.equal(created.status, 200)
  const list = await api('GET', '/api/collections/push_subscriptions/records?perPage=100', a1.token)
  assert.equal(list.status, 200)
  assert.deepEqual(ids(list.body), [created.body.id])
  const del = await api('DELETE', `/api/collections/push_subscriptions/records/${created.body.id}`, a1.token)
  assert.equal(del.status, 204)
})

test('push_subscriptions — NEGATYWNY: A nie widzi subskrypcji B (C-03)', async () => {
  await setup()
  const bSub = await api('POST', '/api/collections/push_subscriptions/records', su, subPayload(b1.user.id))
  assert.equal(bSub.status, 200)
  const list = await api('GET', '/api/collections/push_subscriptions/records?perPage=100', a1.token)
  assert.equal(list.status, 200)
  assert.ok(!ids(list.body).includes(bSub.body.id), 'subskrypcja B wyciekła na liście A')
  const view = await api('GET', `/api/collections/push_subscriptions/records/${bSub.body.id}`, a1.token)
  assert.ok([403, 404].includes(view.status), `oczekiwano 403/404, jest ${view.status}`)
  assert.ok(!JSON.stringify(view.body || {}).includes('push.example.com'), 'wyciek treści cudzej subskrypcji')
})

test('push_subscriptions — NEGATYWNY: zapis z cudzym user odrzucony (C-03)', async () => {
  await setup()
  const r = await api('POST', '/api/collections/push_subscriptions/records', a1.token, subPayload(b1.user.id))
  assert.ok([400, 403].includes(r.status), `oczekiwano 400/403, jest ${r.status}`)
})

test('push_outbox — NEGATYWNY: user nie czyta i nie zapisuje (C-03)', async () => {
  await setup()
  const list = await api('GET', '/api/collections/push_outbox/records?perPage=10', a1.token)
  if (list.status === 200) assert.deepEqual(ids(list.body), [])
  else assert.ok([403, 404].includes(list.status), `nieoczekiwany status listy: ${list.status}`)
  const create = await api('POST', '/api/collections/push_outbox/records', a1.token, {
    pilgrimage: pgA.id,
    title: 'Zmiana planu',
    body: 'test',
    url: '/plan/x',
  })
  assert.ok([400, 403, 404].includes(create.status), `oczekiwano odrzucenia create, jest ${create.status}`)
  const update = await api('PATCH', '/api/collections/push_outbox/records/abcdefghijklmno', a1.token, {
    title: 'X',
  })
  assert.ok([400, 403, 404].includes(update.status), `oczekiwano odrzucenia update, jest ${update.status}`)
  const del = await api('DELETE', '/api/collections/push_outbox/records/abcdefghijklmno', a1.token)
  assert.ok([400, 403, 404].includes(del.status), `oczekiwano odrzucenia delete, jest ${del.status}`)
})

test('push_outbox — superuser widzi kolekcję (kontrola istnienia, C-03)', async () => {
  await setup()
  const r = await api('GET', '/api/collections/push_outbox/records?perPage=5', su)
  assert.equal(r.status, 200)
  assert.ok(Array.isArray(r.body?.items), 'superuser nie widzi push_outbox')
})
