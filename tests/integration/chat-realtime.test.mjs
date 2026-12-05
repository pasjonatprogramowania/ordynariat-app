// Realtime: hook `onRecordAfter*Success` bez `e.next()` przerywa łańcuch PocketBase i zdarzenie
// nie trafia do subskrybentów SSE. Bez tego wiadomości czatu innych osób pojawiały się dopiero po
// odświeżeniu (#364). Test obejmuje każdą kolekcję z takim hookiem: chat_messages, groups, events.
import test from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, makePilgrimageApi, superToken, uid } from './_auth.mjs'

const fakeKey = (tag) => Buffer.from(`pub-${tag}`.padEnd(65, 'x')).toString('base64')
const fakeWrap = (tag) => Buffer.from(`wrapped-${tag}`.padEnd(120, 'y')).toString('base64')

// Otwiera strumień SSE, subskrybuje temat i zbiera surowe ramki.
const listen = async (base, token, topic) => {
  const ctrl = new AbortController()
  const res = await fetch(`${base}/api/realtime`, { signal: ctrl.signal })
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  const state = { buf: '' }
  void (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        state.buf += dec.decode(value)
      }
    } catch {
      /* abort */
    }
  })()
  for (let i = 0; i < 50 && !/clientId/.test(state.buf); i++) await new Promise((r) => setTimeout(r, 50))
  const clientId = /"clientId":"([^"]+)"/.exec(state.buf)[1]
  const sub = await fetch(`${base}/api/realtime`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: token },
    body: JSON.stringify({ clientId, subscriptions: [topic] }),
  })
  assert.equal(sub.status, 204)
  return { state, stop: () => ctrl.abort() }
}

const waitFor = async (pred, ms = 3000) => {
  for (let t = 0; t < ms; t += 50) {
    if (pred()) return true
    await new Promise((r) => setTimeout(r, 50))
  }
  return pred()
}

test('realtime: członek pokoju dostaje wiadomość (obcy nie), grupy i wydarzenia też emitują (#364)', async () => {
  const sink = await startSink(1046)
  let server = null
  const streams = []
  try {
    server = await ensureTestServer({
      port: 8123,
      env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1046', SMTP_TLS: 'false' },
    })
    const base = server.base
    const su = await superToken(base)
    const api = async (method, path, token, body) => {
      const r = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const txt = await r.text()
      return { status: r.status, body: txt ? JSON.parse(txt) : null }
    }
    const pilgrimage = await makePilgrimageApi(base, su)
    const rooms = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pilgrimage.id}"`)}&perPage=50`,
      su,
    )
    const room = rooms.body.items.find((r) => !r.group)
    const alice = await loginAs(base, `rt-alice-${uid()}@example.com`)
    const bob = await loginAs(base, `rt-bob-${uid()}@example.com`)
    const eve = await loginAs(base, `rt-eve-${uid()}@example.com`)
    for (const u of [alice, bob]) {
      const p = await api('POST', '/api/collections/participants/records', su, {
        user: u.user.id,
        pilgrimage: pilgrimage.id,
        first_name: 'Jan',
        last_name: 'Testowy',
        email: u.user.email,
        phone: '600100200',
        consent_processing: true,
        consent_version: '2026-10-11-v1',
        status: 'confirmed',
      })
      assert.equal(p.status, 200, JSON.stringify(p.body))
    }
    await api('POST', '/api/collections/chat_user_keys/records', alice.token, {
      user: alice.user.id,
      public_key: fakeKey('alice'),
    })
    await api('POST', '/api/collections/chat_room_keys/records', alice.token, {
      room: room.id,
      user: alice.user.id,
      key_version: 1,
      wrapped_key: fakeWrap('alice'),
      epoch_root: true,
    })

    const bobRt = await listen(base, bob.token, 'chat_messages')
    const eveRt = await listen(base, eve.token, 'chat_messages')
    streams.push(bobRt, eveRt)

    const sent = await api('POST', '/api/collections/chat_messages/records', alice.token, {
      room: room.id,
      body: '',
      type: 'text',
      pilgrimage: pilgrimage.id,
      ciphertext: Buffer.from(`ct-${'z'.repeat(40)}`).toString('base64'),
      iv: Buffer.from('123456789012').toString('base64'),
      key_version: 1,
    })
    assert.equal(sent.status, 200, JSON.stringify(sent.body))

    assert.ok(
      await waitFor(() => bobRt.state.buf.includes(sent.body.id)),
      `członek pokoju nie dostał zdarzenia realtime:\n${bobRt.state.buf}`,
    )
    assert.ok(!eveRt.state.buf.includes(sent.body.id), 'obcy nie dostaje zdarzenia')

    // Grupy (hook pokoju czatu grupy) i wydarzenia planu (hook kolejki push).
    const suGroups = await listen(base, su, 'groups')
    const suEvents = await listen(base, su, 'events')
    streams.push(suGroups, suEvents)
    const group = await api('POST', '/api/collections/groups/records', su, {
      pilgrimage: pilgrimage.id,
      name: 'Grupa realtime',
    })
    assert.equal(group.status, 200, JSON.stringify(group.body))
    assert.ok(await waitFor(() => suGroups.state.buf.includes(group.body.id)), 'zdarzenie create grupy')
    const day = await api('POST', '/api/collections/plan_days/records', su, {
      pilgrimage: pilgrimage.id,
      date: '2026-08-15 06:00:00.000Z',
      day_number: 1,
      is_published: true,
    })
    assert.equal(day.status, 200, JSON.stringify(day.body))
    const ev = await api('POST', '/api/collections/events/records', su, {
      pilgrimage: pilgrimage.id,
      day: day.body.id,
      slug: `rt-${uid()}`,
      title: 'Msza poranna',
      type: 'mass',
      starts_at: '2026-08-15 08:00:00.000Z',
      place_name: 'Kaplica',
    })
    assert.equal(ev.status, 200, JSON.stringify(ev.body))
    assert.ok(await waitFor(() => suEvents.state.buf.includes(ev.body.id)), 'zdarzenie create wydarzenia')
    const upd = await api('PATCH', `/api/collections/events/records/${ev.body.id}`, su, {
      title: 'Msza wieczorna',
    })
    assert.equal(upd.status, 200, JSON.stringify(upd.body))
    assert.ok(
      await waitFor(() => suEvents.state.buf.includes('Msza wieczorna')),
      'zdarzenie update wydarzenia',
    )
  } finally {
    for (const s of streams) s.stop()
    await server?.cleanup()
    await sink.stop()
  }
})
