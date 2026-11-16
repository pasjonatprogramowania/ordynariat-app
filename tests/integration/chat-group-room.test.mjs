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
})
