// Issue #582 / ADR-0104: pokój czatu dla wielu grup.
// - pokój `groups = [B, C]` widzą członkowie B i C, nie członek A (lista i widok);
// - admin pielgrzymki tworzy pokój wielogrupowy endpointem z `groups` i `name`;
// - endpoint dopisywania do grupy odmawia przy pokoju wielu grup.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'

const server = await ensureTestServer({ port: 8139, env: { TZ: 'UTC' } })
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
const denied = (r) => assert.ok([400, 403, 404].includes(r.status), `oczekiwano odmowy, jest ${r.status}`)
const idsOf = (r) => (r.body?.items || []).map((i) => i.id)

async function makeUser(role, pilgrimageId, extra = {}) {
  const email = `chat-${role}-${uid()}@example.com`
  const created = await api('POST', '/api/collections/users/records', su, {
    email,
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
  assert.equal(patched.status, 200, `PATCH roli ${role}: ${JSON.stringify(patched.body)}`)
  const imp = await api('POST', `/api/collections/users/impersonate/${created.body.id}`, su)
  assert.equal(imp.status, 200, JSON.stringify(imp.body))
  return { id: created.body.id, token: imp.body.token }
}

async function makeParticipant(userId, pilgrimageId, groupId) {
  const r = await api('POST', '/api/collections/participants/records', su, {
    user: userId,
    pilgrimage: pilgrimageId,
    group: groupId,
    first_name: 'Jan',
    last_name: 'Testowy',
    email: `uczestnik-${uid()}@example.com`,
    phone: '600100200',
    consent_processing: true,
    consent_image: true,
    status: 'confirmed',
  })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body.id
}

test('czat grup: pokój wielogrupowy [B, C] izoluje grupę A i tworzy go admin', async () => {
  const pilgrimage = (
    await api('POST', '/api/collections/pilgrimages/records', su, {
      name: 'Pielgrzymka czatu',
      slug: `t-${uid()}`,
      edition: 2026,
      start_date: '2026-08-15 06:00:00.000Z',
      end_date: '2026-08-20 18:00:00.000Z',
      status: 'published',
      enrollment_open: true,
      collect_pesel: true,
      retention_months: 12,
    })
  ).body
  const group = async (name, order) =>
    (
      await api('POST', '/api/collections/groups/records', su, {
        pilgrimage: pilgrimage.id,
        name,
        color: '#112233',
        sort_order: order,
      })
    ).body.id
  const gA = await group('Grupa A', 1)
  const gB = await group('Grupa B', 2)
  const gC = await group('Grupa C', 3)

  const admin = await makeUser('admin', pilgrimage.id)
  const pilgrimA = await makeUser('user', pilgrimage.id)
  const pilgrimB = await makeUser('user', pilgrimage.id)
  const pilgrimC = await makeUser('user', pilgrimage.id)
  await makeParticipant(pilgrimA.id, pilgrimage.id, gA)
  await makeParticipant(pilgrimB.id, pilgrimage.id, gB)
  await makeParticipant(pilgrimC.id, pilgrimage.id, gC)

  const created = await api('POST', '/api/ordynariat/chat/rooms', admin.token, {
    groups: [gB, gC],
    name: 'Czat B i C',
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  assert.deepEqual(created.body.groups.slice().sort(), [gB, gC].sort())
  assert.equal(created.body.group, '')
  assert.equal(created.body.room_type, 'group')
  assert.equal(created.body.name, 'Czat B i C')


  // Powtórzenie zwraca ten sam pokój (bez duplikatu).
  const again = await api('POST', '/api/ordynariat/chat/rooms', admin.token, {
    groups: [gB, gC],
    name: 'Czat B i C',
  })
  assert.equal(again.status, 200, JSON.stringify(again.body))
  assert.equal(again.body.id, created.body.id)

  const list = (token) => api('GET', '/api/collections/chat_rooms/records?perPage=200', token)
  assert.ok(idsOf(await list(pilgrimB.token)).includes(created.body.id), 'członek B nie widzi pokoju')
  assert.ok(idsOf(await list(pilgrimC.token)).includes(created.body.id), 'członek C nie widzi pokoju')
  assert.ok(!idsOf(await list(pilgrimA.token)).includes(created.body.id), 'pokój wyciekł do grupy A')

  const direct = await api('GET', `/api/collections/chat_rooms/records/${created.body.id}`, pilgrimA.token)
  denied(direct)

  const members = await api('POST', `/api/ordynariat/chat/rooms/${created.body.id}/members`, admin.token, {
    userIds: [pilgrimA.id],
  })
  assert.equal(members.status, 400, JSON.stringify(members.body))
  assert.equal(members.body.code, 'multi_group_room')
})
