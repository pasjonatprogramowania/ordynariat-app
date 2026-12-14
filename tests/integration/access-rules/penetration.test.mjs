// R-11: scenariusze penetracyjne wielodostępności (12 przypadków + warianty pozytywne).
// Plik uruchamiany przez `npm run test:integration` (glob *.test.mjs).
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from '../_server.mjs'
import { startSink } from '../_smtp-sink.mjs'
import { loginAs, superToken, uid, makePilgrimageApi } from '../_auth.mjs'

const { base, cleanup } = await ensureTestServer({
  port: 8103,
  env: {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1036',
    SMTP_TLS: 'false',
    OTP_COOLDOWN_SECONDS: '0',
    OTP_MAX_PER_HOUR: '1000',
    PB_RATE_OTP_PER_HOUR: '1000',
    PB_RATE_AUTH_OTP_PER_HOUR: '1000',
    CONSENT_VERSION: '2026-10-11-v1',
  },
})
after(() => cleanup())
const sink = await startSink(1036)
after(() => sink.stop())

const json = (token) => ({ ...(token ? { Authorization: token } : {}), 'Content-Type': 'application/json' })

async function api(method, path, token, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: json(token),
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null }
}

const participantPayload = (userId, pilgrimageId, extra = {}) => ({
  user: userId,
  pilgrimage: pilgrimageId,
  first_name: 'Jan',
  last_name: 'Testowy',
  email: `pen-${uid()}@example.com`,
  phone: '600100200',
  consent_processing: true,
  consent_version: '2026-10-11-v1',
  status: 'pending',
  ...extra,
})

let ctx = null

async function setup() {
  if (ctx) return ctx
  const su = await superToken(base)
  const pgA = await makePilgrimageApi(base, su)
  const pgB = await makePilgrimageApi(base, su)
  const draft = await makePilgrimageApi(base, su, { status: 'draft', enrollment_open: false })
  const a = await loginAs(base, `pen-a-${uid()}@example.com`)
  const b = await loginAs(base, `pen-b-${uid()}@example.com`)
  const adminLogin = await loginAs(base, `pen-admin-${uid()}@example.com`)
  await api('PATCH', `/api/collections/users/records/${a.user.id}`, su, { assigned_pilgrimage: pgA.id })
  await api('PATCH', `/api/collections/users/records/${b.user.id}`, su, { assigned_pilgrimage: pgB.id })
  await api('PATCH', `/api/collections/users/records/${adminLogin.user.id}`, su, {
    role: 'admin',
    assigned_pilgrimage: pgA.id,
  })
  const superadminLogin = await loginAs(base, `pen-super-${uid()}@example.com`)
  await api('PATCH', `/api/collections/users/records/${superadminLogin.user.id}`, su, {
    role: 'admin',
    is_superadmin: true,
    assigned_pilgrimage: pgA.id,
  })

  const pa = (
    await api('POST', '/api/collections/participants/records', su, participantPayload(a.user.id, pgA.id))
  ).body
  const pa2 = (
    await api('POST', '/api/collections/participants/records', su, participantPayload(b.user.id, pgA.id))
  ).body
  const pb = (
    await api('POST', '/api/collections/participants/records', su, participantPayload(b.user.id, pgB.id))
  ).body
  const songDraft = (
    await api('POST', '/api/collections/songs/records', su, {
      pilgrimage: draft.id,
      slug: `draft-${uid()}`,
      title: 'Szkic',
      lines: [{ text: 'la', chords: 'D' }],
      is_published: true,
    })
  ).body
  const pointB = (
    await api('POST', '/api/collections/user_points/records', su, {
      user: b.user.id,
      pilgrimage: pgA.id,
      name: 'Punkt B',
      lat: 52.1,
      lng: 21.1,
    })
  ).body

  ctx = {
    su,
    pgA,
    pgB,
    draft,
    a,
    b,
    admin: adminLogin,
    superadmin: superadminLogin,
    pa,
    pa2,
    pb,
    songDraft,
    pointB,
  }
  return ctx
}

const ids = (body) => (body?.items ?? []).map((item) => item.id)

test('PEN-01: pielgrzym A nie widzi uczestnika B w tej samej pielgrzymce; widzi własny', async () => {
  const c = await setup()
  const list = await api('GET', '/api/collections/participants/records?perPage=100', c.a.token)
  assert.equal(list.status, 200)
  assert.deepEqual(ids(list.body), [c.pa.id])
  assert.ok(list.body.items.every((item) => item.user === c.a.user.id))
})

test('PEN-02: pielgrzym A nie widzi rekordu w innej pielgrzymce', async () => {
  const c = await setup()
  const direct = await api('GET', `/api/collections/participants/records/${c.pb.id}`, c.a.token)
  assert.ok([403, 404].includes(direct.status))
  const list = await api('GET', '/api/collections/participants/records?perPage=100', c.a.token)
  assert.equal(ids(list.body).includes(c.pb.id), false)
})

test('PEN-03: anonim i user nie widzą treści pielgrzymki draft', async () => {
  const c = await setup()
  const anon = await api('GET', '/api/collections/songs/records?perPage=100')
  assert.equal(anon.status, 200)
  assert.equal(ids(anon.body).includes(c.songDraft.id), false)
  const user = await api('GET', '/api/collections/songs/records?perPage=100', c.a.token)
  assert.equal(ids(user.body).includes(c.songDraft.id), false)
  const published = await api('GET', `/api/collections/pilgrimages/records/${c.pgA.id}`)
  assert.ok([403, 404].includes(published.status), `anon pilgrimage ${published.status}`)
  const publishedAuth = await api('GET', `/api/collections/pilgrimages/records/${c.pgA.id}`, c.a.token)
  assert.equal(publishedAuth.status, 200)
})

test('PEN-04: organizator widzi tylko swoją pielgrzymkę; superadmin widzi obie (ADR-0026)', async () => {
  const c = await setup()
  const list = await api('GET', '/api/collections/participants/records?perPage=100', c.admin.token)
  assert.equal(list.status, 200)
  const visible = ids(list.body)
  assert.ok(visible.includes(c.pa.id))
  assert.ok(!visible.includes(c.pb.id))
  const asSuper = await api('GET', '/api/collections/participants/records?perPage=100', c.superadmin.token)
  assert.equal(asSuper.status, 200)
  const svisible = ids(asSuper.body)
  assert.ok(svisible.includes(c.pa.id))
  assert.ok(svisible.includes(c.pa2.id))
  assert.ok(svisible.includes(c.pb.id))
})

test('PEN-05: anonim nie widzi participants, ale może się zapisać przy otwartych zapisach', async () => {
  const c = await setup()
  const list = await api('GET', '/api/collections/participants/records?perPage=100')
  assert.equal(list.status, 200)
  assert.deepEqual(ids(list.body), [])
  assert.equal(list.body.totalItems, 0)

  const created = await api('POST', '/api/collections/participants/records', '', {
    pilgrimage: c.pgA.id,
    user: '',
    first_name: 'Anonim',
    last_name: 'Testowy',
    email: `anon-${uid()}@example.com`,
    phone: '600100200',
    military_unit: '1 Batalion Łączności',
    rank: 'porucznik',
    position: 'dowódca plutonu',
    consent_processing: true,
    consent_image: true,
    consent_version: '2026-10-11-v1',
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
})

test('PEN-06: user nie widzi access_logs ani email_messages', async () => {
  const c = await setup()
  for (const collection of ['access_logs', 'email_messages']) {
    const result = await api('GET', `/api/collections/${collection}/records?perPage=100`, c.a.token)
    assert.equal(result.status, 200)
    assert.equal(result.body.totalItems, 0)
  }
})

test('PEN-07: user nie odczyta user_points, favorites ani push_subscriptions innego użytkownika', async () => {
  const c = await setup()
  const points = await api('GET', '/api/collections/user_points/records?perPage=100', c.a.token)
  assert.equal(points.status, 200)
  assert.equal(points.body.totalItems, 0)
  const direct = await api('GET', `/api/collections/user_points/records/${c.pointB.id}`, c.a.token)
  assert.ok([403, 404].includes(direct.status))

  for (const collection of ['favorites', 'push_subscriptions']) {
    const result = await api('GET', `/api/collections/${collection}/records?perPage=100`, c.a.token)
    assert.equal(result.status, 200)
    assert.equal(result.body.totalItems, 0)
  }
})

test('PEN-08: expand=user,pilgrimage respektuje regułę widoku', async () => {
  const c = await setup()
  const list = await api(
    'GET',
    '/api/collections/participants/records?perPage=100&expand=user,pilgrimage',
    c.a.token,
  )
  assert.equal(list.status, 200)
  assert.deepEqual(ids(list.body), [c.pa.id])
  assert.equal(JSON.stringify(list.body).includes('pen-b-'), false)
  assert.equal(list.body.items[0].expand?.user?.id, c.a.user.id)
})

test('PEN-09: batch nie pozwala działać w imieniu innego użytkownika', async () => {
  const c = await setup()
  const response = await fetch(`${base}/api/batch`, {
    method: 'POST',
    headers: json(c.a.token),
    body: JSON.stringify({
      requests: [
        {
          method: 'PATCH',
          url: `/api/collections/participants/records/${c.pa2.id}`,
          body: { phone: '600999999' },
        },
        {
          method: 'POST',
          url: '/api/collections/favorites/records',
          body: { user: c.b.user.id, pilgrimage: c.pgA.id, item_type: 'song', item_id: 'x' },
        },
      ],
    }),
  })
  const body = await response.json().catch(() => ({}))
  const text = JSON.stringify(body)
  assert.equal(text.includes(c.pa2.id) && text.includes('600999999'), false)
  const forbidden = [c.pa2.id, c.b.user.id]
  for (const id of forbidden) assert.equal(text.includes(`"id":"${id}"`), false)
})

test('PEN-10: realtime nie dostarcza zdarzeń z innej pielgrzymki', async () => {
  const c = await setup()
  const controller = new AbortController()
  const response = await fetch(`${base}/api/realtime`, {
    headers: { Authorization: c.a.token },
    signal: controller.signal,
  })
  assert.equal(response.status, 200)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const events = []
  const pump = async () => {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let index
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const chunk = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        const dataLine = chunk
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .join('')
        if (dataLine) {
          try {
            events.push(JSON.parse(dataLine))
          } catch {
            // komentarz/keepalive
          }
        }
      }
    }
  }
  const pumping = pump()
  const waitFor = async (predicate, timeoutMs) => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const found = events.find(predicate)
      if (found) return found
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return null
  }
  const connect = await waitFor((event) => event.clientId, 3000)
  assert.ok(connect, 'brak PB_CONNECT')
  const subscribe = await fetch(`${base}/api/realtime`, {
    method: 'POST',
    headers: json(c.a.token),
    body: JSON.stringify({ clientId: connect.clientId, subscriptions: ['participants/*'] }),
  })
  assert.ok([200, 204].includes(subscribe.status), `subscribe ${subscribe.status}`)

  await api('POST', '/api/collections/participants/records', c.su, participantPayload(c.b.user.id, c.pgB.id))
  const foreign = await waitFor(
    (event) => event.action === 'create' && event.record?.pilgrimage === c.pgB.id,
    3000,
  )
  assert.equal(foreign, null, 'wyciek zdarzenia z innej pielgrzymki')

  await api(
    'POST',
    '/api/collections/participants/records',
    c.su,
    participantPayload(c.a.user.id, c.pgA.id, {
      status: 'cancelled',
    }),
  )
  const own = await waitFor(
    (event) => event.action === 'create' && event.record?.pilgrimage === c.pgA.id,
    3000,
  )
  assert.ok(own, 'brak zdarzenia z własnej pielgrzymki')
  controller.abort()
  await pumping.catch(() => {})
})

test('PEN-11: zgadywanie identyfikatorów nie zwraca danych', async () => {
  const c = await setup()
  for (const token of [c.a.token, '']) {
    const result = await api('GET', `/api/collections/participants/records/${c.pb.id}`, token)
    assert.ok([403, 404].includes(result.status))
    assert.equal(JSON.stringify(result.body).includes(c.b.user.email), false)
  }
  const own = await api('GET', `/api/collections/participants/records/${c.pa.id}`, c.a.token)
  assert.equal(own.status, 200)
})

test('PEN-12: użytkownik nie zmieni sobie roli na admin', async () => {
  const c = await setup()
  const attempt = await api('PATCH', `/api/collections/users/records/${c.a.user.id}`, c.a.token, {
    role: 'admin',
  })
  assert.ok([400, 403, 404].includes(attempt.status), `status ${attempt.status}`)
  const after = await api('GET', `/api/collections/users/records/${c.a.user.id}`, c.a.token)
  assert.equal(after.body.role, 'user')
})
