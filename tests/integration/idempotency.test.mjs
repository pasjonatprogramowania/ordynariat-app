import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureTestServer } from './_server.mjs'
import { superToken, makePilgrimageApi, uid } from './_auth.mjs'
import { cipherFields, grantRoomKey } from './_e2ee.mjs'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const HOOKS_DIR = join(ROOT, 'apps', 'api', 'hooks')
const ORDERED_HOOKS = [
  'chatMessages.pb.js',
  'chatPollVotes.pb.js',
  'chatPolls.pb.js',
  'chatReactions.pb.js',
  'participantsValidate.pb.js',
  'groupFeatures.pb.js',
]
const hookDirs = []
// PocketBase ładuje pliki hooków w losowej kolejności (mapa Go), więc kolejność wymuszamy
// scaleniem wybranych plików w JEDEN plik: w obrębie pliku rejestracja idzie po kolei.
const orderedHooksDir = (name, order, extra = '') => {
  const dir = join(ROOT, '.tmp-tests', `hooks-${name}-${process.pid}`)
  mkdirSync(dir, { recursive: true })
  cpSync(HOOKS_DIR, dir, { recursive: true })
  for (const file of ORDERED_HOOKS) rmSync(join(dir, file))
  writeFileSync(
    join(dir, '00_kolejnosc.pb.js'),
    order.map((file) => `// ---- ${file} ----\n${readFileSync(join(HOOKS_DIR, file), 'utf8')}`).join('\n') +
      (extra ? `\n// ---- hook testowy ----\n${extra}` : ''),
  )
  hookDirs.push(dir)
  return dir
}
const RULE_FIRST = orderedHooksDir('reguly-pierwsze', [
  'chatMessages.pb.js',
  'chatPollVotes.pb.js',
  'chatPolls.pb.js',
  'chatReactions.pb.js',
  'participantsValidate.pb.js',
  'groupFeatures.pb.js',
])
const GROUP_FIRST = orderedHooksDir('groupfeatures-pierwszy', [
  'groupFeatures.pb.js',
  'chatMessages.pb.js',
  'chatPollVotes.pb.js',
  'chatPolls.pb.js',
  'chatReactions.pb.js',
  'participantsValidate.pb.js',
])

// Hook testowy: żądanie z nagłówkiem X-Probe kończy się błędem przejściowym PO
// zarezerwowaniu klucza; zarezerwowane id wraca w treści błędu.
const PROBE_HOOK = `
onRecordCreateRequest((e) => {
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var headers = (info && info.headers) || {}
  var probe = ''
  for (var name in headers) {
    if (String(name).toLowerCase().replace(/-/g, '_') === 'x_probe') probe = String(headers[name] || '')
  }
  if (!probe) return e.next()
  throw new BadRequestError('probe-fail:' + String(e.record.id || ''))
}, 'participants')
`
const PROBE_FIRST = orderedHooksDir('sonda', ORDERED_HOOKS, PROBE_HOOK)

// Własny serwer PB (hooksDir poza domyślnym): test restartuje go z wymuszoną kolejnością hooków.
const { base, cleanup, restart } = await ensureTestServer({ port: 8095, hooksDir: RULE_FIRST })
after(() => {
  cleanup()
  for (const dir of hookDirs) rmSync(dir, { recursive: true, force: true })
})

const post = (path, token, body, key, headers = {}) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      Authorization: token,
      'Content-Type': 'application/json',
      ...(key ? { 'X-Idempotency-Key': key } : {}),
      ...headers,
    },
    body: JSON.stringify(body),
  })

const parse = async (response) => {
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null }
}

const postJson = async (path, token, body, key, headers) => parse(await post(path, token, body, key, headers))

const getJson = async (path, token) =>
  parse(await fetch(`${base}${path}`, { headers: { Authorization: token } }))

const patchJson = async (path, token, body) =>
  parse(
    await fetch(`${base}${path}`, {
      method: 'PATCH',
      headers: { Authorization: token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )

// Id rekordu z tokenu JWT (superuser/impersonacja): hook idempotencji używa go jako właściciela klucza.
const tokenRecordId = (token) =>
  String(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).id || '')

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'
const randomRecordId = () =>
  Array.from({ length: 15 }, () => ID_ALPHABET[Math.floor(Math.random() * ID_ALPHABET.length)]).join('')

let seq = 0
const uniq = (prefix) => `${prefix}-${uid()}-${seq++}`

const participantBody = (pilgrimage) => ({
  pilgrimage: pilgrimage.id,
  first_name: 'Jan',
  last_name: 'Idempotentny',
  email: `${uniq('idem')}@example.com`,
  phone: '500100100',
  status: 'confirmed',
  consent_processing: true,
  consent_version: '2026-12-14-v2',
})

const countParticipantsByEmail = async (admin, email) => {
  const list = await getJson(
    `/api/collections/participants/records?filter=${encodeURIComponent(`email="${email}"`)}`,
    admin,
  )
  assert.equal(list.status, 200, JSON.stringify(list.body))
  return list.body.totalItems
}

test('X-Idempotency-Key: drugi identyczny zapis dostaje 200 z tym samym id, rekord powstaje raz', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { slug: `idem-${uid()}` })
  const body = {
    pilgrimage: pilgrimage.id,
    first_name: 'Jan',
    last_name: 'Idempotentny',
    email: `idem-${uid()}@example.com`,
    phone: '500100100',
    status: 'confirmed',
    consent_processing: true,
    consent_version: '2026-12-14-v2',
  }
  const key = `idem-key-${uid()}`
  const first = await post('/api/collections/participants/records', admin, body, key)
  assert.equal(first.status, 200)
  const firstBody = await first.json()
  const second = await post('/api/collections/participants/records', admin, body, key)
  assert.equal(second.status, 200)
  const secondBody = await second.json()
  assert.equal(secondBody.id, firstBody.id)

  const list = await fetch(
    `${base}/api/collections/participants/records?filter=${encodeURIComponent(`email="${body.email}"`)}`,
    { headers: { Authorization: admin } },
  ).then((response) => response.json())
  assert.equal(list.totalItems, 1)
})

test('X-Idempotency-Key: 10 równoległych identycznych żądań tworzy jeden rekord i wszystkie dostają 200', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { slug: `idem-par-${uid()}` })
  const body = participantBody(pilgrimage)
  const key = uniq('idem-par')
  const responses = await Promise.all(
    Array.from({ length: 10 }, () => postJson('/api/collections/participants/records', admin, body, key)),
  )
  for (const response of responses) assert.equal(response.status, 200, JSON.stringify(response.body))
  const ids = new Set(responses.map((response) => response.body && response.body.id))
  assert.equal(ids.size, 1, 'wszystkie odpowiedzi mają to samo id')
  assert.equal(await countParticipantsByEmail(admin, body.email), 1)
})

test('X-Idempotency-Key: wiersz pending bez rekordu - ponowienie dokańcza zapis z tym id', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { slug: `idem-row-${uid()}` })
  const body = participantBody(pilgrimage)
  const key = uniq('idem-row')
  const chosenId = randomRecordId()
  const row = await postJson('/api/collections/idempotency_keys/records', admin, {
    owner: tokenRecordId(admin),
    collection: 'participants',
    key,
    record_id: `pending:${chosenId}`,
  })
  assert.equal(row.status, 200, JSON.stringify(row.body))

  const retry = await postJson('/api/collections/participants/records', admin, body, key)
  assert.equal(retry.status, 200, JSON.stringify(retry.body))
  assert.equal(retry.body.id, chosenId)
  const saved = await getJson(`/api/collections/participants/records/${chosenId}`, admin)
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
})

test('X-Idempotency-Key: wiersz pending z istniejącym rekordem - 200 i wiersz zmienia się na samo id', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { slug: `idem-pend-${uid()}` })
  const body = participantBody(pilgrimage)
  const created = await postJson('/api/collections/participants/records', admin, body)
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const key = uniq('idem-pend')
  const row = await postJson('/api/collections/idempotency_keys/records', admin, {
    owner: tokenRecordId(admin),
    collection: 'participants',
    key,
    record_id: `pending:${created.body.id}`,
  })
  assert.equal(row.status, 200, JSON.stringify(row.body))

  const retry = await postJson('/api/collections/participants/records', admin, body, key)
  assert.equal(retry.status, 200, JSON.stringify(retry.body))
  assert.equal(retry.body.id, created.body.id)
  const rows = await getJson(
    `/api/collections/idempotency_keys/records?filter=${encodeURIComponent(`key="${key}"`)}`,
    admin,
  )
  assert.equal(rows.body.totalItems, 1)
  assert.equal(rows.body.items[0].record_id, created.body.id)
})

test('X-Idempotency-Key: nieudana próba nie kasuje wiersza klucza - kolejne żądanie i ponowienie kończą z zarezerwowanym id', async () => {
  await restart(PROBE_FIRST)
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { slug: `idem-sonda-${uid()}` })
  const body = participantBody(pilgrimage)
  const key = uniq('idem-sonda')

  // A: rezerwuje klucz, potem hook testowy rzuca błąd przejściowy (bez zasypiania).
  const failed = await postJson('/api/collections/participants/records', admin, body, key, {
    'X-Probe': '1',
  })
  assert.equal(failed.status, 400, JSON.stringify(failed.body))
  const reservedId = String(failed.body.message)
    .split(':')
    .pop()
    .replace(/[^a-z0-9]/g, '')
  assert.match(reservedId, /^[a-z0-9]{15}$/)

  // B: to samo żądanie bez markera przejmuje `pending` i tworzy rekord.
  const second = await postJson('/api/collections/participants/records', admin, body, key)
  assert.equal(second.status, 200, JSON.stringify(second.body))
  assert.equal(second.body.id, reservedId)

  // Ponowienie: 200 z tym samym id, dokładnie jeden rekord.
  const retry = await postJson('/api/collections/participants/records', admin, body, key)
  assert.equal(retry.status, 200, JSON.stringify(retry.body))
  assert.equal(retry.body.id, reservedId)
  assert.equal(await countParticipantsByEmail(admin, body.email), 1)
})

test('X-Idempotency-Key: samo id (stary wiersz) - zawsze 200, także gdy rekordu już nie ma', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { slug: `idem-plain-${uid()}` })
  const body = participantBody(pilgrimage)
  const key = uniq('idem-plain')
  const chosenId = randomRecordId()
  const row = await postJson('/api/collections/idempotency_keys/records', admin, {
    owner: tokenRecordId(admin),
    collection: 'participants',
    key,
    record_id: chosenId,
  })
  assert.equal(row.status, 200, JSON.stringify(row.body))

  const retry = await postJson('/api/collections/participants/records', admin, body, key)
  assert.equal(retry.status, 200, JSON.stringify(retry.body))
  assert.equal(retry.body.id, chosenId)
  // Samo id znaczy "zakończone": brak rekordu (skasowany) nie jest odtwarzany.
  const saved = await getJson(`/api/collections/participants/records/${chosenId}`, admin)
  assert.equal(saved.status, 404, JSON.stringify(saved.body))
  assert.equal(await countParticipantsByEmail(admin, body.email), 0)
})

test('X-Idempotency-Key: stary wiersz bez record_id nadal daje 409', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { slug: `idem-old-${uid()}` })
  const body = participantBody(pilgrimage)
  const key = uniq('idem-old')
  const row = await postJson('/api/collections/idempotency_keys/records', admin, {
    owner: tokenRecordId(admin),
    collection: 'participants',
    key,
    record_id: '',
  })
  assert.equal(row.status, 200, JSON.stringify(row.body))

  const retry = await postJson('/api/collections/participants/records', admin, body, key)
  assert.equal(retry.status, 409, JSON.stringify(retry.body))
  assert.equal(await countParticipantsByEmail(admin, body.email), 0)
})

test('X-Idempotency-Key: zwykły uczestnik czatu - ten sam klucz to jedna operacja, inny klucz i inny użytkownik to nowe operacje, odmowa nie blokuje klucza', async () => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { slug: `idem-czat-${uid()}` })

  // Zwykły użytkownik z tokenem (impersonacja jak w pilgrimage-chat-switch.test.mjs).
  const makeUser = async () => {
    const created = await postJson('/api/collections/users/records', admin, {
      email: `idem-czat-${uid()}@example.com`,
      password: 'haslo-testowe-12345',
      passwordConfirm: 'haslo-testowe-12345',
      verified: true,
      role: 'user',
      consent_marketing: false,
    })
    assert.equal(created.status, 200, JSON.stringify(created.body))
    const logged = await postJson(`/api/collections/users/impersonate/${created.body.id}`, admin)
    assert.equal(logged.status, 200, JSON.stringify(logged.body))
    return { user: created.body, token: logged.body.token }
  }

  // Uczestnik pielgrzymki - to daje dostęp do pokoju pielgrzymki.
  const joinPilgrimage = async (user) => {
    const participant = await postJson('/api/collections/participants/records', admin, {
      user: user.id,
      pilgrimage: pilgrimage.id,
      first_name: 'Jan',
      last_name: 'Testowy',
      email: `uczestnik-${uid()}@example.com`,
      phone: '600100200',
      consent_processing: true,
      consent_version: '2026-12-14-v2',
      status: 'confirmed',
    })
    assert.equal(participant.status, 200, JSON.stringify(participant.body))
  }

  const u1 = await makeUser()
  const u2 = await makeUser()
  await joinPilgrimage(u1.user)
  await joinPilgrimage(u2.user)

  const rooms = await getJson(
    `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pilgrimage.id}"`)}&perPage=50`,
    admin,
  )
  assert.equal(rooms.status, 200, JSON.stringify(rooms.body))
  const room = rooms.body.items.find((item) => !item.group && item.room_type !== 'direct')
  assert.ok(room, 'pielgrzymka ma główny pokój czatu')

  // Liczenie wierszy jako superuser - filtr po pokoju i autorze wystarcza,
  // bo każdy test ma świeżą pielgrzymkę i świeżych użytkowników.
  const countRows = async (collection, userId) => {
    const filter = encodeURIComponent(`room="${room.id}" && author="${userId}"`)
    const rows = await getJson(`/api/collections/${collection}/records?filter=${filter}&perPage=1`, admin)
    assert.equal(rows.status, 200, JSON.stringify(rows.body))
    return rows.body.totalItems
  }

  // Punkty 1-4 na jednej kolekcji.
  const prove = async ({ collection, validBody, refusedBody }) => {
    const path = `/api/collections/${collection}/records`
    const count = (userId) => countRows(collection, userId)
    const key = `idem-${collection}-${uid()}`

    // 1. Ten sam klucz i ten sam payload: 200 dwa razy, to samo id, dokładnie jeden wiersz.
    const first = await postJson(path, u1.token, validBody(), key)
    assert.equal(first.status, 200, `${collection}: pierwszy zapis ${JSON.stringify(first.body)}`)
    const repeated = await postJson(path, u1.token, validBody(), key)
    assert.equal(repeated.status, 200, `${collection}: powtórzenie ${JSON.stringify(repeated.body)}`)
    assert.equal(repeated.body.id, first.body.id, `${collection}: ten sam klucz = to samo id`)
    assert.equal(await count(u1.user.id), 1, `${collection}: po powtórzeniu jest jeden wiersz`)

    // 2. Inny klucz z tym samym payloadem: druga operacja i drugi wiersz.
    const other = await postJson(path, u1.token, validBody(), `${key}-b`)
    assert.equal(other.status, 200, `${collection}: inny klucz ${JSON.stringify(other.body)}`)
    assert.notEqual(other.body.id, first.body.id, `${collection}: inny klucz = nowe id`)
    assert.equal(await count(u1.user.id), 2, `${collection}: po innym kluczu są dwa wiersze`)

    // 3. Odmowa zostawia wiersz klucza jako `pending:`: poprawione ponowienie kończy
    // zapis z zarezerwowanym id, a powtórzona odmowa to ta sama odmowa.
    // Kolejność hooków w PocketBase nie jest stała (pochodzą z mapy Go), więc niczego
    // z niej nie wnioskujemy. Odmowę zwraca walidacja rdzenia w Save, wołana tylko
    // wewnątrz e.next(); przy już użytym kluczu idempotencja odpowiada 200 ze starym id
    // i e.next() nie dochodzi do głosu - dlatego próba z odmienionym payloadem daje 200
    // (o ile sam hook kolekcji ją przyjmie, a te payloady przyjmuje).
    const probe = await postJson(path, u1.token, refusedBody(), key)
    assert.equal(probe.status, 200, `${collection}: idempotencja przed odmową`)
    assert.equal(probe.body.id, first.body.id, `${collection}: próba zwraca istniejące id`)
    const refused = await postJson(path, u1.token, refusedBody(), `${key}-c`)
    assert.equal(refused.status, 400, `${collection}: odmowa ${JSON.stringify(refused.body)}`)
    const again = await postJson(path, u1.token, refusedBody(), `${key}-c`)
    assert.equal(again.status, 400, `${collection}: powtórzona odmowa ${JSON.stringify(again.body)}`)
    assert.equal(again.body.message, refused.body.message, `${collection}: ta sama odmowa`)
    const keyRows = await getJson(
      `/api/collections/idempotency_keys/records?filter=${encodeURIComponent(`key="${key}-c"`)}`,
      admin,
    )
    assert.equal(keyRows.body.totalItems, 1, `${collection}: wiersz klucza zostaje po odmowie`)
    const pending = String(keyRows.body.items[0].record_id)
    assert.ok(pending.startsWith('pending:'), `${collection}: wiersz zostaje pending (${pending})`)
    assert.equal(await count(u1.user.id), 2, `${collection}: odmowa nie tworzy wiersza`)
    const retried = await postJson(path, u1.token, validBody(), `${key}-c`)
    assert.equal(
      retried.status,
      200,
      `${collection}: klucz działa po odmowie ${JSON.stringify(retried.body)}`,
    )
    assert.equal(
      retried.body.id,
      pending.slice('pending:'.length),
      `${collection}: ponowienie kończy zarezerwowane id`,
    )
    assert.equal(await count(u1.user.id), 3, `${collection}: ponowienie tworzy wiersz`)

    // 4. Ten sam klucz innego użytkownika to inna operacja (własny wiersz).
    const foreign = await postJson(path, u2.token, validBody(), key)
    assert.equal(
      foreign.status,
      200,
      `${collection}: klucz drugiego użytkownika ${JSON.stringify(foreign.body)}`,
    )
    assert.notEqual(foreign.body.id, first.body.id, `${collection}: klucz drugiego użytkownika = nowe id`)
    assert.equal(await count(u2.user.id), 1, `${collection}: drugi użytkownik ma własny wiersz`)
    assert.equal(await count(u1.user.id), 3, `${collection}: wiersze pierwszego użytkownika bez zmian`)
  }

  // Klucze pokoju potrzebne do szyfrowanych wiadomości obu użytkowników.
  await grantRoomKey(base, admin, room.id, u1.user.id)
  await grantRoomKey(base, admin, room.id, u2.user.id)
  const messageFields = cipherFields('idem-czat')

  await prove({
    collection: 'chat_messages',
    validBody: () => ({ room: room.id, ...messageFields, type: 'text' }),
    // Brak `type`: hook przyjmuje (domyślnie text, poprawny szyfrogram i klucz),
    // a wymagane pole odrzuca walidacja rdzenia w Save.
    refusedBody: () => ({ room: room.id, ...messageFields }),
  })

  await prove({
    collection: 'chat_polls',
    validBody: () => ({
      room: room.id,
      question: 'Kiedy zbiórka?',
      options: [
        { id: 'o1', label: 'Rano' },
        { id: 'o2', label: 'Wieczorem' },
      ],
      multi: false,
    }),
    // `options` ponad maxSize=10000: hook przyjmuje 2 opcje, a limit pola JSON
    // odrzuca walidacja rdzenia w Save.
    refusedBody: () => ({
      room: room.id,
      question: 'Kiedy zbiórka?',
      options: [
        { id: 'o1', label: 'x'.repeat(6000) },
        { id: 'o2', label: 'y'.repeat(6000) },
      ],
      multi: false,
    }),
  })

  // Głos w ankiecie jednokrotnego wyboru powtórzony z tym samym kluczem.
  // Idempotencja musi odpowiedzieć przed regułą „jeden głos" niezależnie od kolejności hooków:
  // powtórzenie to 200 z tym samym id, nigdy 400. Równoległe wyścigi pokrywa test kolejności niżej.
  const poll = await postJson('/api/collections/chat_polls/records', admin, {
    room: room.id,
    author: u1.user.id,
    question: 'Jedna opcja?',
    options: [
      { id: 'o1', label: 'Tak' },
      { id: 'o2', label: 'Nie' },
    ],
    multi: false,
  })
  assert.equal(poll.status, 200, JSON.stringify(poll.body))
  const voteKey = `idem-vote-${uid()}`
  const voteBody = { poll: poll.body.id, option_id: 'o1', user: u1.user.id }
  const firstVote = await postJson('/api/collections/chat_poll_votes/records', u1.token, voteBody, voteKey)
  assert.equal(firstVote.status, 200, JSON.stringify(firstVote.body))
  const repeatedVote = await postJson('/api/collections/chat_poll_votes/records', u1.token, voteBody, voteKey)
  assert.equal(repeatedVote.status, 200, JSON.stringify(repeatedVote.body))
  assert.equal(repeatedVote.body.id, firstVote.body.id, 'powtórny głos: to samo id')
  const votes = await getJson(
    `/api/collections/chat_poll_votes/records?filter=${encodeURIComponent(`poll="${poll.body.id}" && user="${u1.user.id}"`)}`,
    admin,
  )
  assert.equal(votes.body.totalItems, 1, 'dokładnie jeden głos użytkownika')

  // Ten sam filtr, którego używa kolejka offline (poll && user && option_id), kluczem zwykłego
  // użytkownika: ponowienie po zamknięciu ankiety nie może oddać drugiego głosu.
  const queuePath = `/api/collections/chat_poll_votes/records?filter=${encodeURIComponent(
    `poll = "${poll.body.id}" && user = "${u1.user.id}" && option_id = "o1"`,
  )}`
  const queuedVote = await getJson(queuePath, u1.token)
  assert.equal(queuedVote.status, 200, JSON.stringify(queuedVote.body))
  assert.equal(queuedVote.body.totalItems, 1, 'kolejka widzi własny głos')
  const closed = await patchJson(`/api/collections/chat_polls/records/${poll.body.id}`, admin, {
    closes_at: new Date(Date.now() - 60_000).toISOString(),
  })
  assert.equal(closed.status, 200, JSON.stringify(closed.body))
  const queuedAfterClose = await getJson(queuePath, u1.token)
  assert.equal(queuedAfterClose.body.totalItems, 1, 'po zamknięciu ankiety kolejka nadal widzi głos')
})

const makeChatUser = async (admin) => {
  const created = await postJson('/api/collections/users/records', admin, {
    email: `idem-user-${uid()}@example.com`,
    password: 'haslo-testowe-12345',
    passwordConfirm: 'haslo-testowe-12345',
    verified: true,
    role: 'user',
    consent_marketing: false,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const logged = await postJson(`/api/collections/users/impersonate/${created.body.id}`, admin)
  assert.equal(logged.status, 200, JSON.stringify(logged.body))
  return { user: created.body, token: logged.body.token }
}

const joinPilgrimage = async (admin, pilgrimage, user) => {
  const participant = await postJson('/api/collections/participants/records', admin, {
    user: user.id,
    pilgrimage: pilgrimage.id,
    first_name: 'Jan',
    last_name: 'Testowy',
    email: `uczestnik-${uid()}@example.com`,
    phone: '600100200',
    consent_processing: true,
    consent_version: '2026-12-14-v2',
    status: 'confirmed',
  })
  assert.equal(participant.status, 200, JSON.stringify(participant.body))
}

const chatFixture = async (prefix) => {
  const admin = await superToken(base)
  const pilgrimage = await makePilgrimageApi(base, admin, { slug: `${prefix}-${uid()}` })
  const u1 = await makeChatUser(admin)
  await joinPilgrimage(admin, pilgrimage, u1.user)
  const rooms = await getJson(
    `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pilgrimage.id}"`)}&perPage=50`,
    admin,
  )
  assert.equal(rooms.status, 200, JSON.stringify(rooms.body))
  const room = rooms.body.items.find((item) => !item.group && item.room_type !== 'direct')
  assert.ok(room, 'pielgrzymka ma główny pokój czatu')
  await grantRoomKey(base, admin, room.id, u1.user.id)
  return { admin, pilgrimage, room, u1 }
}

const countRows = async (admin, collection, filter) => {
  const rows = await getJson(
    `/api/collections/${collection}/records?filter=${encodeURIComponent(filter)}`,
    admin,
  )
  assert.equal(rows.status, 200, JSON.stringify(rows.body))
  return rows.body.totalItems
}

// 10 równoległych identycznych żądań jednego użytkownika z tym samym kluczem:
// wszystkie 200, jedno id, jeden wiersz.
const proveParallel = async ({ order, admin, u1, label, collection, payload, filter }) => {
  const key = uniq(`par-${label}`)
  const responses = await Promise.all(
    Array.from({ length: 10 }, () =>
      postJson(`/api/collections/${collection}/records`, u1.token, payload, key),
    ),
  )
  for (const response of responses) {
    assert.equal(response.status, 200, `${order} ${label}: ${JSON.stringify(response.body)}`)
  }
  const ids = new Set(responses.map((response) => response.body && response.body.id))
  assert.equal(ids.size, 1, `${order} ${label}: jedno id`)
  assert.equal(await countRows(admin, collection, filter), 1, `${order} ${label}: jeden wiersz`)
}

test('X-Idempotency-Key: 10 równoległych żądań zwykłego użytkownika - wszystkie 200 i jeden wiersz w OBU kolejnościach hooków', async () => {
  for (const [order, dir] of [
    ['reguły pierwsze', RULE_FIRST],
    ['groupFeatures pierwszy', GROUP_FIRST],
  ]) {
    await restart(dir)
    const { admin, room, u1 } = await chatFixture(`par-${uid()}`)
    const fields = (tag) => ({ room: room.id, ...cipherFields(tag), type: 'text' })

    const messageFields = cipherFields(uniq('par-msg'))
    await proveParallel({
      order,
      admin,
      u1,
      label: 'chat_messages',
      collection: 'chat_messages',
      payload: { room: room.id, ...messageFields, type: 'text' },
      filter: `ciphertext="${messageFields.ciphertext}"`,
    })

    const question = `Pytanie ${uniq('par-poll')}`
    await proveParallel({
      order,
      admin,
      u1,
      label: 'chat_polls',
      collection: 'chat_polls',
      payload: {
        room: room.id,
        question,
        options: [
          { id: 'o1', label: 'A' },
          { id: 'o2', label: 'B' },
        ],
        multi: false,
      },
      filter: `question="${question}"`,
    })

    const poll = await postJson('/api/collections/chat_polls/records', admin, {
      room: room.id,
      author: u1.user.id,
      question: `Głos ${uniq('par-vote')}`,
      options: [
        { id: 'o1', label: 'A' },
        { id: 'o2', label: 'B' },
      ],
      multi: false,
    })
    assert.equal(poll.status, 200, JSON.stringify(poll.body))
    await proveParallel({
      order,
      admin,
      u1,
      label: 'chat_poll_votes',
      collection: 'chat_poll_votes',
      payload: { poll: poll.body.id, option_id: 'o1', user: u1.user.id },
      filter: `poll="${poll.body.id}"`,
    })

    const message = await postJson(
      '/api/collections/chat_messages/records',
      u1.token,
      fields(uniq('par-rea')),
    )
    assert.equal(message.status, 200, JSON.stringify(message.body))
    await proveParallel({
      order,
      admin,
      u1,
      label: 'chat_reactions',
      collection: 'chat_reactions',
      payload: { message: message.body.id, emoji: 'ok', user: u1.user.id },
      filter: `message="${message.body.id}"`,
    })

    // Świeża pielgrzymka w tej rundzie: reguła „jeden zapis na pielgrzymkę" nie odrzuci równoległych.
    const parallelPilgrimage = await makePilgrimageApi(base, admin, { slug: `par-part-${uid()}` })
    const participant = {
      ...participantBody(parallelPilgrimage),
      user: u1.user.id,
      military_unit: 'JW 1234',
      rank: 'szer.',
      position: 'kierowca',
      birth_date: '1990-01-01 00:00:00.000Z',
      consent_image: true,
    }
    await proveParallel({
      order,
      admin,
      u1,
      label: 'participants',
      collection: 'participants',
      payload: participant,
      filter: `email="${participant.email}"`,
    })
  }
})

// Utrata dostępu do czatu po zapisie: reguły kolekcji odmawiają, więc ponowienie
// z tym samym kluczem musi dostać odpowiedź guardu, zanim reguła dojdzie do głosu.
test('X-Idempotency-Key: reguły pierwsze - po utracie dostępu ponowienie wiadomości, ankiety, reakcji i uczestnika daje 200 z tym samym id', async () => {
  await restart(RULE_FIRST)
  const { admin, pilgrimage, room, u1 } = await chatFixture(`seq-${uid()}`)

  const createWithKey = async (collection, payload, token) => {
    const key = uniq(`seq-${collection}`)
    const created = await postJson(`/api/collections/${collection}/records`, token, payload, key)
    assert.equal(created.status, 200, `${collection}: ${JSON.stringify(created.body)}`)
    return { collection, key, id: created.body.id, payload, token }
  }

  const message = await createWithKey(
    'chat_messages',
    { room: room.id, ...cipherFields(uniq('seq-msg')), type: 'text' },
    u1.token,
  )
  const poll = await createWithKey(
    'chat_polls',
    {
      room: room.id,
      question: `Pytanie ${uniq('seq-poll')}`,
      options: [
        { id: 'o1', label: 'A' },
        { id: 'o2', label: 'B' },
      ],
      multi: false,
    },
    u1.token,
  )
  const reaction = await createWithKey(
    'chat_reactions',
    { message: message.id, emoji: 'ok', user: u1.user.id },
    u1.token,
  )
  // Uczestnik w DRUGIEJ pielgrzymce: ponowienie utknie na regule „masz już zapis”.
  const second = await makePilgrimageApi(base, admin, { slug: `seq-part-${uid()}` })
  const participant = await createWithKey(
    'participants',
    {
      ...participantBody(second),
      user: u1.user.id,
      military_unit: 'JW 1234',
      rank: 'szer.',
      position: 'kierowca',
      birth_date: '1990-01-01 00:00:00.000Z',
      consent_image: true,
    },
    u1.token,
  )

  // Utrata dostępu do czatu: bez udziału w pielgrzymce reguły czatu odmawiają.
  const rows = await getJson(
    `/api/collections/participants/records?filter=${encodeURIComponent(`user="${u1.user.id}" && pilgrimage="${pilgrimage.id}"`)}`,
    admin,
  )
  assert.equal(rows.body.totalItems, 1, JSON.stringify(rows.body))
  const removed = await fetch(`${base}/api/collections/participants/records/${rows.body.items[0].id}`, {
    method: 'DELETE',
    headers: { Authorization: admin },
  })
  assert.ok([200, 204].includes(removed.status), `delete uczestnika: ${removed.status}`)

  for (const item of [message, poll, reaction, participant]) {
    const retry = await postJson(
      `/api/collections/${item.collection}/records`,
      item.token,
      item.payload,
      item.key,
    )
    assert.equal(retry.status, 200, `${item.collection}: ${JSON.stringify(retry.body)}`)
    assert.equal(retry.body.id, item.id, `${item.collection}: to samo id`)
  }
})

test('X-Idempotency-Key: późne ponowienie nie przywraca skasowanego rekordu (głos, reakcja, uczestnik)', async () => {
  const { admin, pilgrimage, room, u1 } = await chatFixture(`del-${uid()}`)

  const createWithKey = async (collection, payload, token) => {
    const key = uniq(`del-${collection}`)
    const created = await postJson(`/api/collections/${collection}/records`, token, payload, key)
    assert.equal(created.status, 200, `${collection}: ${JSON.stringify(created.body)}`)
    return { key, id: created.body.id }
  }
  const remove = async (collection, id, token) => {
    const response = await fetch(`${base}/api/collections/${collection}/records/${id}`, {
      method: 'DELETE',
      headers: { Authorization: token },
    })
    assert.ok([200, 204].includes(response.status), `${collection}: delete ${response.status}`)
  }
  const retry = async (collection, payload, key, token) => {
    const again = await postJson(`/api/collections/${collection}/records`, token, payload, key)
    assert.equal(again.status, 200, `${collection}: ${JSON.stringify(again.body)}`)
    return again.body.id
  }

  const poll = await postJson('/api/collections/chat_polls/records', admin, {
    room: room.id,
    author: u1.user.id,
    question: `Kasowanie ${uniq('del-poll')}`,
    options: [
      { id: 'o1', label: 'A' },
      { id: 'o2', label: 'B' },
    ],
    multi: false,
  })
  assert.equal(poll.status, 200, JSON.stringify(poll.body))
  const voteBody = { poll: poll.body.id, option_id: 'o1', user: u1.user.id }
  const vote = await createWithKey('chat_poll_votes', voteBody, u1.token)
  await remove('chat_poll_votes', vote.id, u1.token)
  assert.equal(await retry('chat_poll_votes', voteBody, vote.key, u1.token), vote.id)
  assert.equal(await countRows(admin, 'chat_poll_votes', `poll="${poll.body.id}"`), 0)

  const message = await postJson('/api/collections/chat_messages/records', u1.token, {
    room: room.id,
    ...cipherFields(uniq('del-rea')),
    type: 'text',
  })
  assert.equal(message.status, 200, JSON.stringify(message.body))
  const reactionBody = { message: message.body.id, emoji: 'ok', user: u1.user.id }
  const reaction = await createWithKey('chat_reactions', reactionBody, u1.token)
  await remove('chat_reactions', reaction.id, u1.token)
  assert.equal(await retry('chat_reactions', reactionBody, reaction.key, u1.token), reaction.id)
  assert.equal(await countRows(admin, 'chat_reactions', `message="${message.body.id}"`), 0)

  const participant = participantBody(pilgrimage)
  const saved = await createWithKey('participants', participant, admin)
  await remove('participants', saved.id, admin)
  assert.equal(await retry('participants', participant, saved.key, admin), saved.id)
  assert.equal(await countParticipantsByEmail(admin, participant.email), 0)
})

test('X-Idempotency-Key: wyłączony czat - zakończone ponowienie 200, nowy zapis 403 (guard w groupFeatures)', async () => {
  await restart(GROUP_FIRST)
  const { admin, pilgrimage, room, u1 } = await chatFixture(`off-${uid()}`)
  const key = uniq('off-msg')
  const body = { room: room.id, ...cipherFields(uniq('off')), type: 'text' }
  const first = await postJson('/api/collections/chat_messages/records', u1.token, body, key)
  assert.equal(first.status, 200, JSON.stringify(first.body))

  const off = await fetch(`${base}/api/collections/pilgrimages/records/${pilgrimage.id}`, {
    method: 'PATCH',
    headers: { Authorization: admin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_disabled: true }),
  })
  assert.equal(off.status, 200)

  // Zakończone ponowienie odsłania tylko id właścicielowi klucza.
  const retry = await postJson('/api/collections/chat_messages/records', u1.token, body, key)
  assert.equal(retry.status, 200, JSON.stringify(retry.body))
  assert.equal(retry.body.id, first.body.id)
  // Jeszcze nieutworzony rekord nadal dostaje 403 - przełącznik czatu nietknięty.
  const fresh = await postJson(
    '/api/collections/chat_messages/records',
    u1.token,
    { room: room.id, ...cipherFields(uniq('off-new')), type: 'text' },
    uniq('off-new'),
  )
  assert.equal(fresh.status, 403, JSON.stringify(fresh.body))
})

test('X-Idempotency-Key: /api/batch - błąd późniejszego żądania nie jest połknięty, klucz wraca po rollbacku', async () => {
  await restart(RULE_FIRST)
  const { admin, room, u1 } = await chatFixture(`batch-${uid()}`)
  const settings = (batch) =>
    fetch(`${base}/api/settings`, {
      method: 'PATCH',
      headers: { Authorization: admin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ batch }),
    })
  assert.equal((await settings({ enabled: true, maxRequests: 50, timeout: 5, maxBodySize: 0 })).status, 200)
  try {
    const fields = cipherFields(uniq('batch'))
    const key = uniq('batch')
    const batch = await postJson('/api/batch', u1.token, {
      requests: [
        {
          method: 'POST',
          url: '/api/collections/chat_messages/records',
          headers: { 'X-Idempotency-Key': key },
          body: { room: room.id, ...fields, type: 'text' },
        },
        {
          method: 'POST',
          url: '/api/collections/chat_messages/records',
          headers: { 'X-Idempotency-Key': uniq('batch-bad') },
          body: { room: room.id, ...cipherFields(uniq('batch-bad')) },
        },
      ],
    })
    assert.equal(batch.status, 400, JSON.stringify(batch.body))
    // Rollback całej transakcji: rekord i wiersz klucza znikają.
    assert.equal(await countRows(admin, 'chat_messages', `ciphertext="${fields.ciphertext}"`), 0)
    const keys = await getJson(
      `/api/collections/idempotency_keys/records?filter=${encodeURIComponent(`key="${key}"`)}`,
      admin,
    )
    assert.equal(keys.body.totalItems, 0)
    // Ponowienie po rollbacku normalnie tworzy wiadomość.
    const retry = await postJson(
      '/api/collections/chat_messages/records',
      u1.token,
      { room: room.id, ...fields, type: 'text' },
      key,
    )
    assert.equal(retry.status, 200, JSON.stringify(retry.body))
    assert.equal(await countRows(admin, 'chat_messages', `ciphertext="${fields.ciphertext}"`), 1)
  } finally {
    await settings({ enabled: false, maxRequests: 50, timeout: 3, maxBodySize: 0 })
  }
})
