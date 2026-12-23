// ADR-0117 (#689): wyłączanie czatu całej pielgrzymki (`pilgrimages.chat_disabled`).
// Pielgrzym z grupą, bez grupy i opiekun dostają 403; admin czyta pokoje, ale nie tworzy
// treści; wyłączenie czyści niewysłane push; druga pielgrzymka działa bez zmian;
// ponowne włączenie przywraca odczyt starych pokoi i wiadomości.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'
import { enc } from './_e2ee.mjs'

const CHAT_OFF = 'Czat jest wyłączony w tej pielgrzymce.'
const E2EE = '/api/ordynariat/chat/e2ee'
const E2EE_ROUTES = [
  ['POST', `${E2EE}/auto-recovery/seal`],
  ['POST', `${E2EE}/auto-recovery/unseal`],
  ['DELETE', `${E2EE}/auto-recovery`],
  ['POST', `${E2EE}/pairings`],
  ['POST', `${E2EE}/pairings/x/approve`],
  ['POST', `${E2EE}/pairings/x/consume`],
]
const DENIED = 'Ta funkcja jest wyłączona dla Twojej grupy.'

const server = await ensureTestServer({ port: 8142, env: { TZ: 'UTC' } })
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

async function makeUser(role, pilgrimageId, extra = {}) {
  const created = await api('POST', '/api/collections/users/records', su, {
    email: `chat-switch-${role}-${uid()}@example.com`,
    password: 'haslo-testowe-12345',
    passwordConfirm: 'haslo-testowe-12345',
    verified: true,
    role: 'user',
    consent_marketing: false,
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

async function makePilgrimage(name) {
  const r = await api('POST', '/api/collections/pilgrimages/records', su, {
    name,
    slug: `t-${uid()}`,
    edition: 2026,
    start_date: '2026-08-15 06:00:00.000Z',
    end_date: '2026-08-20 18:00:00.000Z',
    status: 'published',
    enrollment_open: true,
    retention_months: 0,
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body.id
}

async function makeGroup(pilgrimage, name) {
  const r = await api('POST', '/api/collections/groups/records', su, { pilgrimage, name })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body.id
}

async function roomsOf(pilgrimage, filter = '') {
  const r = await api('GET', `/api/collections/chat_rooms/records?perPage=200`, su)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return (r.body.items || []).filter((room) => room.pilgrimage === pilgrimage && (!filter || filter(room)))
}

async function outboxOf(roomId) {
  const r = await api(
    'GET',
    `/api/collections/chat_push_outbox/records?perPage=100&filter=${encodeURIComponent(`room="${roomId}"`)}`,
    su,
  )
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body.items || []
}

async function sendMessage(token, roomId, userId, tag) {
  return api('POST', '/api/collections/chat_messages/records', token, {
    room: roomId,
    ...(await enc(base, su, roomId, userId, tag)),
    type: 'text',
    body: '',
  })
}

const pid = await makePilgrimage('Pielgrzymka przełącznik czatu')
const pid2 = await makePilgrimage('Pielgrzymka druga')
const gA = await makeGroup(pid, 'Grupa A')
const g2 = await makeGroup(pid2, 'Grupa 2')

const adminUser = await makeUser('admin', pid)
const guardianUser = await makeUser('opiekun', pid, { guardian_group: gA })
const userA = await makeUser('user', pid)
const userNoGroup = await makeUser('user', pid)
const user2 = await makeUser('user', pid2)
const user2b = await makeUser('user', pid2)
await makeParticipant(userA, pid, gA)
await makeParticipant(userNoGroup, pid, '')
await makeParticipant(user2, pid2, g2)
await makeParticipant(user2b, pid2, g2)

const [roomP1] = await roomsOf(pid, (r) => !r.group && r.room_type !== 'direct')
const [roomP2] = await roomsOf(pid2, (r) => !r.group && r.room_type !== 'direct')
assert.ok(roomP1, 'pokój pielgrzymki p1 istnieje')
assert.ok(roomP2, 'pokój pielgrzymki p2 istnieje')

const beforeMsg = await sendMessage(userA.token, roomP1.id, userA.id, 'before')
assert.equal(beforeMsg.status, 200, JSON.stringify(beforeMsg.body))
const oldMsgId = beforeMsg.body.id

test('przed wyłączeniem pielgrzymka ma niewysłane wpisy push', async () => {
  const rows = await outboxOf(roomP1.id)
  assert.ok(rows.length >= 1, `brak wpisów chat_push_outbox: ${JSON.stringify(rows)}`)
  assert.ok(
    rows.some((row) => !row.sent_at),
    'brak niewysłanego wpisu push',
  )
})

test('druga pielgrzymka działa bez zmian przed i po wyłączeniu pierwszej', async () => {
  const msg2 = await sendMessage(user2.token, roomP2.id, user2.id, 'p2-before')
  assert.equal(msg2.status, 200, JSON.stringify(msg2.body))
  const list = await api(
    'GET',
    `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pid2}"`)}`,
    user2.token,
  )
  assert.equal(list.status, 200, JSON.stringify(list.body))
  assert.ok(
    (list.body.items || []).some((r) => r.id === roomP2.id),
    'pielgrzym p2 widzi swój pokój',
  )
})

test('flaga grupy bez flagi pielgrzymki daje komunikat o grupie', async () => {
  const patch = await api('PATCH', `/api/collections/groups/records/${gA}`, su, {
    disabled_features: ['chat'],
  })
  assert.equal(patch.status, 200, JSON.stringify(patch.body))
  const list = await api('GET', '/api/collections/chat_rooms/records', userA.token)
  assert.equal(list.status, 403, JSON.stringify(list.body))
  assert.equal(list.body?.message, DENIED)
  const reset = await api('PATCH', `/api/collections/groups/records/${gA}`, su, {
    disabled_features: [],
  })
  assert.equal(reset.status, 200, JSON.stringify(reset.body))
})

test('wyłączenie czatu pielgrzymki czyści niewysłane push i blokuje pielgrzymów oraz opiekuna', async () => {
  const patch = await api('PATCH', `/api/collections/pilgrimages/records/${pid}`, su, {
    chat_disabled: true,
  })
  assert.equal(patch.status, 200, JSON.stringify(patch.body))
  assert.equal(patch.body.chat_disabled, true)

  assert.equal((await outboxOf(roomP1.id)).length, 0, 'niewysłane wpisy push pielgrzymki zostały usunięte')

  for (const [who, token] of [
    ['pielgrzym z grupą', userA.token],
    ['pielgrzym bez grupy', userNoGroup.token],
    ['opiekun', guardianUser.token],
  ]) {
    const list = await api('GET', '/api/collections/chat_rooms/records', token)
    assert.equal(list.status, 403, `${who} lista pokoi: ${JSON.stringify(list.body)}`)
    assert.equal(list.body?.message, CHAT_OFF, `${who} dostaje komunikat o pielgrzymce`)
    const directory = await api('GET', `/api/ordynariat/chat/directory?pilgrimage=${pid}`, token)
    assert.equal(directory.status, 403, `${who} katalog: ${JSON.stringify(directory.body)}`)
    assert.equal(directory.body?.message, CHAT_OFF)
    const roomsRoute = await api('POST', '/api/ordynariat/chat/rooms', token, { group: gA })
    assert.equal(roomsRoute.status, 403, `${who} trasa pokoi: ${JSON.stringify(roomsRoute.body)}`)
    assert.equal(roomsRoute.body?.message, CHAT_OFF)
    for (const [method, path] of E2EE_ROUTES) {
      const res = await api(method, path, token, {})
      assert.deepEqual([res.status, res.body?.message], [403, CHAT_OFF], `${who} ${path}`)
    }
  }
})

test('admin czyta pokoje i stare wiadomości, ale nie tworzy treści ani pokoi', async () => {
  const list = await api('GET', '/api/collections/chat_rooms/records', adminUser.token)
  assert.equal(list.status, 200, JSON.stringify(list.body))
  assert.ok(
    (list.body.items || []).some((r) => r.id === roomP1.id),
    'admin widzi pokój pielgrzymki',
  )

  const oldMsg = await api('GET', `/api/collections/chat_messages/records/${oldMsgId}`, adminUser.token)
  assert.equal(oldMsg.status, 200, JSON.stringify(oldMsg.body))

  const message = await api('POST', '/api/collections/chat_messages/records', adminUser.token, {
    room: roomP1.id,
    ...(await enc(base, su, roomP1.id, adminUser.id, 'admin-off')),
    type: 'text',
    body: '',
  })
  assert.equal(message.status, 403, JSON.stringify(message.body))
  assert.equal(message.body?.message, CHAT_OFF)

  const roomCreate = await api('POST', '/api/ordynariat/chat/rooms', adminUser.token, { group: gA })
  assert.equal(roomCreate.status, 403, JSON.stringify(roomCreate.body))
  assert.equal(roomCreate.body?.message, CHAT_OFF)

  const groupCreate = await api('POST', '/api/ordynariat/chat/groups', adminUser.token, {
    name: 'Nowa grupa',
    pilgrimage: pid,
  })
  assert.equal(groupCreate.status, 403, JSON.stringify(groupCreate.body))
  assert.equal(groupCreate.body?.message, CHAT_OFF)

  const share = await api('POST', `/api/ordynariat/chat/rooms/${roomP1.id}/share-history`, adminUser.token, {
    recipientName: 'Test',
    limit: 5,
  })
  assert.equal(share.status, 403, JSON.stringify(share.body))
  assert.equal(share.body?.message, CHAT_OFF)

  const attendance = await api('POST', '/api/ordynariat/chat/attendance', adminUser.token, {
    room: roomP1.id,
    title: 'Obecność',
    deadline: new Date(Date.now() + 3600 * 1000).toISOString(),
    userIds: [userA.id],
  })
  assert.equal(attendance.status, 403, JSON.stringify(attendance.body))
  assert.equal(attendance.body?.message, CHAT_OFF)

  const suMessage = await api('POST', '/api/collections/chat_messages/records', su, {
    room: roomP1.id,
    type: 'text',
    body: '',
    ciphertext: Buffer.from(`ct-su-${'z'.repeat(40)}`).toString('base64'),
    iv: Buffer.from('123456789012').toString('base64'),
    key_version: 1,
  })
  assert.equal(suMessage.status, 403, JSON.stringify(suMessage.body))
  assert.equal(suMessage.body?.message, CHAT_OFF)
  assert.equal((await outboxOf(roomP1.id)).length, 0, 'po wyłączeniu nie powstają nowe wpisy push')
})

test('zapis pielgrzymki i grupy przy wyłączonym czacie nie zawodzi i zakłada pokoje', async () => {
  const renamed = await api('PATCH', `/api/collections/pilgrimages/records/${pid}`, su, {
    name: 'Pielgrzymka przełącznik czatu (off)',
  })
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body))
  const created = await api('POST', '/api/collections/groups/records', su, {
    pilgrimage: pid,
    name: 'Grupa utworzona przy wyłączonym czacie',
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  const groupRooms = await roomsOf(pid, (room) => room.group === created.body.id)
  assert.equal(groupRooms.length, 1, 'pokój grupy powstał mimo wyłączonego czatu')
  const groupRenamed = await api('PATCH', `/api/collections/groups/records/${created.body.id}`, su, {
    name: 'Grupa po zmianie nazwy',
  })
  assert.equal(groupRenamed.status, 200, JSON.stringify(groupRenamed.body))
})

test('osoba przypisana do wyłączonej pielgrzymki nie dostaje push z pokoju innej pielgrzymki', async () => {
  const dualUser = await makeUser('user', pid)
  await makeParticipant(dualUser, pid2, g2)
  const before = await outboxOf(roomP2.id)
  const msg = await sendMessage(user2.token, roomP2.id, user2.id, 'p2-dual')
  assert.equal(msg.status, 200, JSON.stringify(msg.body))
  const rows = await outboxOf(roomP2.id)
  assert.equal(
    rows.filter((row) => row.user === dualUser.id).length,
    0,
    'brak push do osoby z wyłączonym czatem',
  )
  assert.equal(
    rows.filter((row) => row.user === user2b.id).length,
    before.filter((row) => row.user === user2b.id).length + 1,
    'pozostali odbiorcy nadal dostają push',
  )
})

test('druga pielgrzymka po wyłączeniu pierwszej nadal tworzy wiadomości i push', async () => {
  const msg2 = await sendMessage(user2.token, roomP2.id, user2.id, 'p2-after')
  assert.equal(msg2.status, 200, JSON.stringify(msg2.body))
  assert.ok((await outboxOf(roomP2.id)).length >= 1, 'druga pielgrzymka ma wpisy push')
})

test('ponowne włączenie czatu przywraca odczyt starych pokoi i wiadomości', async () => {
  const patch = await api('PATCH', `/api/collections/pilgrimages/records/${pid}`, su, {
    chat_disabled: false,
  })
  assert.equal(patch.status, 200, JSON.stringify(patch.body))

  const list = await api('GET', '/api/collections/chat_rooms/records?perPage=200', userA.token)
  assert.equal(list.status, 200, JSON.stringify(list.body))
  assert.ok(
    (list.body.items || []).some((r) => r.id === roomP1.id),
    'pielgrzym znów widzi stary pokój',
  )

  const messages = await api(
    'GET',
    `/api/collections/chat_messages/records?perPage=100&filter=${encodeURIComponent(`room="${roomP1.id}"`)}`,
    userA.token,
  )
  assert.equal(messages.status, 200, JSON.stringify(messages.body))
  assert.ok(
    (messages.body.items || []).some((m) => m.id === oldMsgId),
    'pielgrzym znów czyta starą wiadomość',
  )

  const afterOn = await sendMessage(userA.token, roomP1.id, userA.id, 'after-on')
  assert.equal(afterOn.status, 200, JSON.stringify(afterOn.body))
})

test('osoba przypisana do włączonej pielgrzymki dostaje push mimo zapisu w grupie z wyłączonym czatem innej', async () => {
  const patch = await api('PATCH', `/api/collections/groups/records/${g2}`, su, {
    disabled_features: ['chat'],
  })
  assert.equal(patch.status, 200, JSON.stringify(patch.body))

  const dualUser = await makeUser('user', pid)
  await makeParticipant(dualUser, pid, '')
  await makeParticipant(dualUser, pid2, g2)
  const msg = await sendMessage(userA.token, roomP1.id, userA.id, 'p1-dual-on')
  assert.equal(msg.status, 200, JSON.stringify(msg.body))
  const rows = await outboxOf(roomP1.id)
  assert.equal(
    rows.filter((row) => row.user === dualUser.id).length,
    1,
    'push z pielgrzymki, do której osoba jest przypisana, nie może być wykluczony przez grupę innej pielgrzymki',
  )

  const groupOffUser = await makeUser('user', pid2)
  await makeParticipant(groupOffUser, pid2, g2)
  const sender2 = await makeUser('user', pid2)
  await makeParticipant(sender2, pid2, '')
  const msg2 = await sendMessage(sender2.token, roomP2.id, sender2.id, 'p2-group-off')
  assert.equal(msg2.status, 200, JSON.stringify(msg2.body))
  const rows2 = await outboxOf(roomP2.id)
  assert.equal(
    rows2.filter((row) => row.user === groupOffUser.id).length,
    0,
    'osoba z grupy z wyłączonym czatem nie dostaje push',
  )

  const reset = await api('PATCH', `/api/collections/groups/records/${g2}`, su, {
    disabled_features: [],
  })
  assert.equal(reset.status, 200, JSON.stringify(reset.body))
})

test('katalog: pielgrzym zapisany do włączonej B czyta B, a do wyłączonej A dostaje 403; admin czyta A', async () => {
  const offPg = await makePilgrimage('Katalog wyłączony')
  const onPg = await makePilgrimage('Katalog włączony')
  const patch = await api('PATCH', `/api/collections/pilgrimages/records/${offPg}`, su, {
    chat_disabled: true,
  })
  assert.equal(patch.status, 200, JSON.stringify(patch.body))

  const pilgrim = await makeUser('user', onPg)
  await makeParticipant(pilgrim, offPg, '')
  await makeParticipant(pilgrim, onPg, '')

  const off = await api('GET', `/api/ordynariat/chat/directory?pilgrimage=${offPg}`, pilgrim.token)
  assert.equal(off.status, 403, JSON.stringify(off.body))
  assert.equal(off.body?.message, CHAT_OFF)
  const on = await api('GET', `/api/ordynariat/chat/directory?pilgrimage=${onPg}`, pilgrim.token)
  assert.equal(on.status, 200, JSON.stringify(on.body))

  const admin = await makeUser('admin', offPg)
  const adminRead = await api('GET', `/api/ordynariat/chat/directory?pilgrimage=${offPg}`, admin.token)
  assert.equal(adminRead.status, 200, JSON.stringify(adminRead.body))
})
