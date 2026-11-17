// Czat grupy: sztab (admin/opiekun) zaklada pokoj czatu dla grupy.
// - admin swojej pielgrzymki: tak,
// - opiekun swojej grupy: tak, cudzej: nie,
// - zwykly uczestnik: nie.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'

test('czat grupy: tworzenie przez sztabu', async () => {
  const server = await ensureTestServer({ port: 8096, env: { TZ: 'UTC' } })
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
    return { status: r.status, body: txt ? JSON.parse(txt) : null }
  }

  const pilgrimage = await api('POST', '/api/collections/pilgrimages/records', su, {
    name: 'Pielgrzymka testowa',
    slug: `t-${uid()}`,
    edition: 2026,
    start_date: '2026-08-15 06:00:00.000Z',
    end_date: '2026-08-20 18:00:00.000Z',
    status: 'published',
    enrollment_open: true,
    collect_pesel: true,
    retention_months: 12,
  })
  const groupA = await api('POST', '/api/collections/groups/records', su, {
    pilgrimage: pilgrimage.body.id,
    name: 'Grupa A',
    color: '#112233',
    sort_order: 1,
  })
  const groupB = await api('POST', '/api/collections/groups/records', su, {
    pilgrimage: pilgrimage.body.id,
    name: 'Grupa B',
    color: '#445566',
    sort_order: 2,
  })

  const makeUser = async (prefix) => {
    const created = await api('POST', '/api/collections/users/records', su, {
      email: `${prefix}-${uid()}@example.com`,
      password: 'haslo-testowe-12345',
      passwordConfirm: 'haslo-testowe-12345',
      verified: true,
      role: 'user',
      consent_marketing: false,
    })
    assert.equal(created.status, 200, JSON.stringify(created.body))
    return created.body
  }
  const tokenOf = async (id) => {
    const r = await api('POST', '/api/collections/users/impersonate/' + id, su)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    return r.body.token
  }

  // Admin pielgrzymki: moze zalozyc czat swojej grupy.
  const adminUser = await makeUser('admin')
  await api('PATCH', '/api/collections/users/records/' + adminUser.id, su, {
    role: 'admin',
    assigned_pilgrimage: pilgrimage.body.id,
  })
  const adminToken = await tokenOf(adminUser.id)
  const created = await api('POST', '/api/ordynariat/chat/rooms', adminToken, {
    group: groupA.body.id,
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  assert.equal(created.body.group, groupA.body.id)
  assert.equal(created.body.room_type, 'group')

  // Powtorne wywolanie zwraca ten sam pokoj (bez duplikatu).
  const again = await api('POST', '/api/ordynariat/chat/rooms', adminToken, {
    group: groupA.body.id,
  })
  assert.equal(again.status, 200)
  assert.equal(again.body.id, created.body.id)

  // Opiekun: tak dla swojej grupy, nie dla cudzej.
  const guardian = await makeUser('opiekun')
  await api('PATCH', '/api/collections/users/records/' + guardian.id, su, {
    role: 'opiekun',
    assigned_pilgrimage: pilgrimage.body.id,
    guardian_group: groupA.body.id,
  })
  const guardianToken = await tokenOf(guardian.id)
  const own = await api('POST', '/api/ordynariat/chat/rooms', guardianToken, {
    group: groupA.body.id,
  })
  assert.equal(own.status, 200, JSON.stringify(own.body))
  const foreign = await api('POST', '/api/ordynariat/chat/rooms', guardianToken, {
    group: groupB.body.id,
  })
  assert.equal(foreign.status, 403, JSON.stringify(foreign.body))

  // Zwykly uczestnik: brak dostepu.
  const pilgrim = await makeUser('pilgrim')
  const pilgrimToken = await tokenOf(pilgrim.id)
  const denied = await api('POST', '/api/ordynariat/chat/rooms', pilgrimToken, {
    group: groupA.body.id,
  })
  assert.equal(denied.status, 403, JSON.stringify(denied.body))

  // Sprawdzenie obecności: tylko uczestnicy grupy pokoju (T-4).
  const participantPayload = (userId, groupId) => ({
    user: userId,
    pilgrimage: pilgrimage.body.id,
    group: groupId,
    first_name: 'Jan',
    last_name: 'Kowalski',
    email: `p-${uid()}@example.com`,
    phone: '600100200',
    military_unit: '1 Brygada Pancerna',
    rank: 'kapral',
    position: 'dowódca drużyny',
    consent_processing: true,
    consent_image: true,
    status: 'confirmed',
  })
  const groupMember = await makeUser('czlon')
  const memberPart = await api(
    'POST',
    '/api/collections/participants/records',
    su,
    participantPayload(groupMember.id, groupA.body.id),
  )
  assert.equal(memberPart.status, 200, JSON.stringify(memberPart.body))

  const outsider = await makeUser('obcy')
  const outsiderPart = await api(
    'POST',
    '/api/collections/participants/records',
    su,
    participantPayload(outsider.id, groupB.body.id),
  )
  assert.equal(outsiderPart.status, 200, JSON.stringify(outsiderPart.body))

  const deadline = new Date(Date.now() + 3600 * 1000).toISOString()
  const okCheck = await api('POST', '/api/ordynariat/chat/attendance', adminToken, {
    room: created.body.id,
    title: 'Zbiórka poranna',
    deadline,
    userIds: [groupMember.id],
  })
  assert.equal(okCheck.status, 200, JSON.stringify(okCheck.body))
  assert.equal(okCheck.body.entries.length, 1)
  assert.equal(okCheck.body.entries[0].user, groupMember.id)

  const rejected = await api('POST', '/api/ordynariat/chat/attendance', adminToken, {
    room: created.body.id,
    title: 'Zbiórka poranna 2',
    deadline,
    userIds: [outsider.id],
  })
  assert.equal(rejected.status, 400, JSON.stringify(rejected.body))
  assert.equal(rejected.body.code, 'no_valid_users')

  // ADR-0053: sztab dopisuje osoby z całej pielgrzymki do grupy pokoju.
  const adminAdd = await api('POST', `/api/ordynariat/chat/rooms/${created.body.id}/members`, adminToken, {
    userIds: [outsider.id],
  })
  assert.equal(adminAdd.status, 200, JSON.stringify(adminAdd.body))
  assert.equal(adminAdd.body.updated, 1)
  const outsiderAfter = await api('GET', '/api/collections/participants/records/' + outsiderPart.body.id, su)
  assert.equal(outsiderAfter.body.group, groupA.body.id)

  // Opiekun cudzej grupy nie dopisze do pokoju grupy A.
  const guardianB = await makeUser('opiekunb')
  await api('PATCH', '/api/collections/users/records/' + guardianB.id, su, {
    role: 'opiekun',
    assigned_pilgrimage: pilgrimage.body.id,
    guardian_group: groupB.body.id,
  })
  const guardianBToken = await tokenOf(guardianB.id)
  const deniedAdd = await api(
    'POST',
    `/api/ordynariat/chat/rooms/${created.body.id}/members`,
    guardianBToken,
    { userIds: [groupMember.id] },
  )
  assert.equal(deniedAdd.status, 403, JSON.stringify(deniedAdd.body))

  // Opiekun grupy A dopisuje osobę spoza swojej grupy (cała pielgrzymka).
  const extra = await makeUser('extra')
  const extraPart = await api(
    'POST',
    '/api/collections/participants/records',
    su,
    participantPayload(extra.id, groupB.body.id),
  )
  assert.equal(extraPart.status, 200, JSON.stringify(extraPart.body))
  const guardianAdd = await api(
    'POST',
    `/api/ordynariat/chat/rooms/${created.body.id}/members`,
    guardianToken,
    { userIds: [extra.id] },
  )
  assert.equal(guardianAdd.status, 200, JSON.stringify(guardianAdd.body))
  assert.equal(guardianAdd.body.updated, 1)

  // ADR-0053: opiekun zakłada nową podgrupę i od razu zarządza jej czatem.
  const newGroup = await api('POST', '/api/ordynariat/chat/groups', guardianToken, {
    pilgrimage: pilgrimage.body.id,
    name: 'Służba liturgiczna',
  })
  assert.equal(newGroup.status, 200, JSON.stringify(newGroup.body))
  assert.ok(newGroup.body.id)

  const duplicate = await api('POST', '/api/ordynariat/chat/groups', guardianToken, {
    pilgrimage: pilgrimage.body.id,
    name: 'Służba liturgiczna',
  })
  assert.equal(duplicate.status, 409, JSON.stringify(duplicate.body))
  assert.equal(duplicate.body.code, 'group_exists')

  const newRoom = await api('POST', '/api/ordynariat/chat/rooms', guardianToken, {
    group: newGroup.body.id,
  })
  assert.equal(newRoom.status, 200, JSON.stringify(newRoom.body))

  const newRoomMembers = await api(
    'POST',
    `/api/ordynariat/chat/rooms/${newRoom.body.id}/members`,
    guardianToken,
    { userIds: [groupMember.id] },
  )
  assert.equal(newRoomMembers.status, 200, JSON.stringify(newRoomMembers.body))
  assert.equal(newRoomMembers.body.updated, 1)

  // Uczestnik nie zakłada podgrupy.
  const pilgrimGroup = await api('POST', '/api/ordynariat/chat/groups', pilgrimToken, {
    pilgrimage: pilgrimage.body.id,
    name: 'Grupa uczestnika',
  })
  assert.equal(pilgrimGroup.status, 403, JSON.stringify(pilgrimGroup.body))

  // Superadministrator PocketBase (bez roli/assigned) też otwiera czat grupy
  // (`e.hasSuperuserAuth()` w JSVM — regresja ADR-0053 wyłączająca api-examples).
  const suRoom = await api('POST', '/api/ordynariat/chat/rooms', su, { group: groupB.body.id })
  assert.equal(suRoom.status, 200, JSON.stringify(suRoom.body))
  assert.equal(suRoom.body.group, groupB.body.id)
})
