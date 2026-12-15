// #470 / ADR-0093: flagi funkcji per grupa (`groups.disabled_features`).
// Zapis tylko admin pielgrzymki; opiekun, pielgrzym i admin innej pielgrzymki dostają odmowę.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'

test('groups.disabled_features: zapis tylko admin pielgrzymki, izolacja grup i pielgrzymek', async () => {
  const server = await ensureTestServer({ port: 8131, env: { TZ: 'UTC' } })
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

  const makePilgrimage = async (name) => {
    const res = await api('POST', '/api/collections/pilgrimages/records', su, {
      name,
      slug: `t-${uid()}-${name.length}`,
      edition: 2026,
      start_date: '2026-08-15 06:00:00.000Z',
      end_date: '2026-08-20 18:00:00.000Z',
      status: 'published',
      enrollment_open: true,
      retention_months: 0,
    })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return res.body.id
  }
  const makeGroup = async (pilgrimage, name) => {
    const res = await api('POST', '/api/collections/groups/records', su, { pilgrimage, name })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return res.body
  }
  const makeUser = async (label, patch) => {
    const created = await api('POST', '/api/collections/users/records', su, {
      email: `${label}-${uid()}@example.com`,
      password: 'haslo-testowe-12345',
      passwordConfirm: 'haslo-testowe-12345',
      verified: true,
      role: 'user',
    })
    assert.equal(created.status, 200, JSON.stringify(created.body))
    const updated = await api('PATCH', '/api/collections/users/records/' + created.body.id, su, patch)
    assert.equal(updated.status, 200, JSON.stringify(updated.body))
    const token = await api('POST', '/api/collections/users/impersonate/' + created.body.id, su)
    assert.equal(token.status, 200, JSON.stringify(token.body))
    return token.body.token
  }
  const readFlags = async (groupId) =>
    (await api('GET', '/api/collections/groups/records/' + groupId, su)).body.disabled_features

  const p1 = await makePilgrimage('Pielgrzymka jeden')
  const p2 = await makePilgrimage('Pielgrzymka dwa')
  const groupA = await makeGroup(p1, 'Grupa A')
  const groupB = await makeGroup(p1, 'Grupa B')
  const groupC = await makeGroup(p2, 'Grupa C')

  // Brak flag = wszystkie funkcje włączone.
  assert.deepEqual(groupA.disabled_features, [])

  const admin1 = await makeUser('admin1', { role: 'admin', assigned_pilgrimage: p1 })
  const admin2 = await makeUser('admin2', { role: 'admin', assigned_pilgrimage: p2 })
  const guardianA = await makeUser('opiekun-a', {
    role: 'opiekun',
    assigned_pilgrimage: p1,
    guardian_group: groupA.id,
  })
  const pilgrimA = await makeUser('pielgrzym-a', { role: 'user', assigned_pilgrimage: p1 })
  const pilgrimC = await makeUser('pielgrzym-c', { role: 'user', assigned_pilgrimage: p2 })

  // Admin pielgrzymki zapisuje flagi swojej grupy.
  const saved = await api('PATCH', '/api/collections/groups/records/' + groupA.id, admin1, {
    disabled_features: ['asystent', 'msza'],
  })
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  assert.deepEqual([...saved.body.disabled_features].sort(), ['asystent', 'msza'])

  // Zakładki rdzeniowej i nieznanej wartości nie da się wyłączyć.
  const core = await api('PATCH', '/api/collections/groups/records/' + groupA.id, admin1, {
    disabled_features: ['plan'],
  })
  assert.equal(core.status, 400, 'plan nie jest wyłączalną funkcją')

  // Opiekun, pielgrzym i admin innej pielgrzymki nie zmieniają flag.
  for (const [who, token] of [
    ['opiekun', guardianA],
    ['pielgrzym', pilgrimA],
    ['admin innej pielgrzymki', admin2],
  ]) {
    const res = await api('PATCH', '/api/collections/groups/records/' + groupA.id, token, {
      disabled_features: ['chat'],
    })
    assert.notEqual(res.status, 200, `${who} nie może zapisać flag`)
  }
  assert.deepEqual([...(await readFlags(groupA.id))].sort(), ['asystent', 'msza'])

  // Zmiana flag grupy A nie zmienia grupy B.
  assert.deepEqual(await readFlags(groupB.id), [])

  // Odczyt: pielgrzym pielgrzymki widzi flagi grup swojej pielgrzymki.
  const pilgrimView = await api('GET', '/api/collections/groups/records/' + groupA.id, pilgrimA)
  assert.equal(pilgrimView.status, 200)
  assert.deepEqual([...pilgrimView.body.disabled_features].sort(), ['asystent', 'msza'])

  // Opiekun grupy A nie widzi grupy B; pielgrzym innej pielgrzymki nie widzi grupy A.
  const guardianOther = await api('GET', '/api/collections/groups/records/' + groupB.id, guardianA)
  assert.equal(guardianOther.status, 404)
  const foreign = await api('GET', '/api/collections/groups/records/' + groupA.id, pilgrimC)
  assert.equal(foreign.status, 404)
  const foreignList = await api('GET', '/api/collections/groups/records?perPage=50', pilgrimC)
  const foreignIds = (foreignList.body.items || []).map((g) => g.id)
  assert.ok(foreignIds.includes(groupC.id))
  assert.ok(!foreignIds.includes(groupA.id), 'pielgrzym innej pielgrzymki nie widzi grupy A')

  // Ponowne włączenie: pusta lista.
  const cleared = await api('PATCH', '/api/collections/groups/records/' + groupA.id, admin1, {
    disabled_features: [],
  })
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body))
  assert.deepEqual(cleared.body.disabled_features, [])
})
