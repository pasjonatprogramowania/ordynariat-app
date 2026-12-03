// Audyt #338 (P0): anonim i obcy użytkownik nie czytają chat_messages.
// Pusty `@request.auth.id` pasował do `?=` na pustych relacjach (dm_participants,
// participants.user) — reguły bez strażnika zwracały wiadomości bez logowania.
import test from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { loginAs, makePilgrimageApi, superToken, uid } from './_auth.mjs'

test('chat_messages: anonim i obcy użytkownik nie widzą wiadomości (DM z pustymi uczestnikami)', async () => {
  let server = null
  try {
    server = await ensureTestServer({ port: 8097 })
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
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pilgrimage.id}"`)}`,
      su,
    )
    const room = rooms.body.items[0]
    assert.ok(room, 'pokój pielgrzymki istnieje')

    const author = await loginAs(base, `autor-${uid()}@example.com`)
    const mk = (room_type, body) =>
      api('POST', '/api/collections/chat_messages/records', su, {
        room: room.id,
        pilgrimage: pilgrimage.id,
        room_type,
        body,
        type: 'text',
        author: author.user.id,
        author_name: 'Test',
      })
    const dm = await mk('direct', 'prywatna wiadomość')
    const pub = await mk('pilgrimage', 'wiadomość pokoju')
    assert.equal(dm.status, 200, JSON.stringify(dm.body))
    assert.equal(pub.status, 200)
    // Uczestnik bez konta (user = "") — wcześniej pasował do anonima.
    await api('POST', '/api/collections/participants/records', su, {
      pilgrimage: pilgrimage.id,
      first_name: 'Bez',
      last_name: 'Konta',
      email: `bez-${uid()}@example.com`,
      phone: '600100201',
      status: 'confirmed',
    })

    // Kontrola dodatnia: uczestnik pielgrzymki nadal czyta wiadomość pokoju, ale nie DM.
    const own = await api('POST', '/api/collections/participants/records', su, {
      user: author.user.id,
      pilgrimage: pilgrimage.id,
      first_name: 'Jan',
      last_name: 'Autor',
      email: author.user.email,
      phone: '600100202',
      status: 'confirmed',
    })
    assert.equal(own.status, 200, JSON.stringify(own.body))
    const ownList = await api('GET', '/api/collections/chat_messages/records?perPage=50', author.token)
    assert.deepEqual(
      ownList.body.items.map((m) => m.id),
      [pub.body.id],
      'uczestnik widzi tylko wiadomość pokoju',
    )

    const anonList = await api('GET', '/api/collections/chat_messages/records?perPage=50')
    assert.equal(anonList.status, 200)
    assert.equal(anonList.body.totalItems, 0, 'anonim nie widzi żadnych wiadomości')
    for (const id of [dm.body.id, pub.body.id]) {
      const v = await api('GET', `/api/collections/chat_messages/records/${id}`)
      assert.equal(v.status, 404, 'anonim nie widzi pojedynczej wiadomości')
    }

    const outsider = await loginAs(base, `obcy-${uid()}@example.com`)
    const outList = await api('GET', '/api/collections/chat_messages/records?perPage=50', outsider.token)
    assert.equal(outList.body.totalItems, 0, 'obcy użytkownik nie widzi wiadomości')
    const outView = await api('GET', `/api/collections/chat_messages/records/${dm.body.id}`, outsider.token)
    assert.equal(outView.status, 404)
  } finally {
    await server?.cleanup()
  }
})
