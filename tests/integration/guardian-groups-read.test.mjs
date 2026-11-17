// H-02 regresja: opiekun widzi dokladnie swoja grupe (nie inne).
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'

test('grupy: opiekun widzi tylko swoja grupe', async () => {
  const server = await ensureTestServer({ port: 8097, env: { TZ: 'UTC' } })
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

  const email = `opiekun-${uid()}@example.com`
  const user = await api('POST', '/api/collections/users/records', su, {
    email,
    password: 'haslo-testowe-12345',
    passwordConfirm: 'haslo-testowe-12345',
    verified: true,
    role: 'opiekun',
    consent_marketing: false,
  })
  assert.equal(user.status, 200, JSON.stringify(user.body))
  await api('PATCH', '/api/collections/users/records/' + user.body.id, su, {
    role: 'opiekun',
    assigned_pilgrimage: pilgrimage.body.id,
    guardian_group: groupA.body.id,
  })
  const token = await api('POST', '/api/collections/users/impersonate/' + user.body.id, su)
  assert.equal(token.status, 200, JSON.stringify(token.body))

  const list = await api('GET', '/api/collections/groups/records?perPage=50', token.body.token)
  assert.equal(list.status, 200)
  const ids = (list.body.items || []).map((g) => g.id)
  assert.ok(ids.includes(groupA.body.id), 'opiekun widzi swoja grupe')
  assert.ok(!ids.includes(groupB.body.id), 'opiekun nie widzi innej grupy')
})
