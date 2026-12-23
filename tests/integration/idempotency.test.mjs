import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, makePilgrimageApi, uid } from './_auth.mjs'
import { cipherFields, grantRoomKey } from './_e2ee.mjs'

const { base, cleanup } = await ensureTestServer({ port: 8095 })
after(() => cleanup())

const post = (path, token, body, key) =>
  fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      Authorization: token,
      'Content-Type': 'application/json',
      ...(key ? { 'X-Idempotency-Key': key } : {}),
    },
    body: JSON.stringify(body),
  })

const parse = async (response) => {
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null }
}

const postJson = async (path, token, body, key) => parse(await post(path, token, body, key))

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

    // 3. Odmowa PO zapisaniu wiersza klucza nie blokuje klucza.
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
    assert.equal(await count(u1.user.id), 2, `${collection}: odmowa nie tworzy wiersza`)
    const retried = await postJson(path, u1.token, validBody(), `${key}-c`)
    assert.equal(
      retried.status,
      200,
      `${collection}: klucz działa po odmowie ${JSON.stringify(retried.body)}`,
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
  // Kolejność hooków nie jest stała: idempotencja przed chatPollVotes daje 200
  // z tym samym id, a chatPollVotes przed idempotencją odrzuca drugi głos jako 400.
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
  assert.ok(
    repeatedVote.status === 400 ||
      (repeatedVote.status === 200 && repeatedVote.body.id === firstVote.body.id),
    `powtórny głos: ${repeatedVote.status} ${JSON.stringify(repeatedVote.body)}`,
  )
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
