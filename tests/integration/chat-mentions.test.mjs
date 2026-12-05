// ADR-0063 pkt 2: wzmianki — serwer filtruje `mentions` do członków pokoju (+ `all`),
// grupy wzmianek (`chat_mention_groups`) zarządza sztab, czytają członkowie pokoju.
import test from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, makePilgrimageApi, superToken, uid } from './_auth.mjs'

const fakeKey = (tag) => Buffer.from(`pub-${tag}`.padEnd(65, 'x')).toString('base64')
const fakeWrap = (tag) => Buffer.from(`wrapped-${tag}`.padEnd(120, 'y')).toString('base64')
const cipher = () => ({
  ciphertext: Buffer.from(`ct-${Math.random()}-${'z'.repeat(40)}`).toString('base64'),
  iv: Buffer.from('123456789012').toString('base64'),
})

test('czat: wzmianki filtrowane do członków, grupy wzmianek tylko dla sztabu (ADR-0063)', async () => {
  const sink = await startSink(1045)
  let server = null
  try {
    server = await ensureTestServer({
      port: 8123,
      env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1045', SMTP_TLS: 'false' },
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
      let parsed = null
      try {
        parsed = txt ? JSON.parse(txt) : null
      } catch {
        parsed = txt
      }
      return { status: r.status, body: parsed }
    }
    const pilgrimage = await makePilgrimageApi(base, su)
    const other = await makePilgrimageApi(base, su)
    const rooms = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pilgrimage.id}"`)}&perPage=50`,
      su,
    )
    const room = rooms.body.items.find((r) => !r.group)
    const enroll = async (u) => {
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
    const alice = await loginAs(base, `m-alice-${uid()}@example.com`)
    const bob = await loginAs(base, `m-bob-${uid()}@example.com`)
    const eve = await loginAs(base, `m-eve-${uid()}@example.com`)
    const admin = await loginAs(base, `m-admin-${uid()}@example.com`)
    const otherAdmin = await loginAs(base, `m-oadmin-${uid()}@example.com`)
    await enroll(alice)
    await enroll(bob)
    for (const [u, pg] of [
      [admin, pilgrimage.id],
      [otherAdmin, other.id],
    ]) {
      const r = await api('PATCH', `/api/collections/users/records/${u.user.id}`, su, {
        role: 'admin',
        assigned_pilgrimage: pg,
      })
      assert.equal(r.status, 200, JSON.stringify(r.body))
    }

    await api('POST', '/api/collections/chat_user_keys/records', alice.token, {
      user: alice.user.id,
      public_key: fakeKey('alice'),
    })
    const root = await api('POST', '/api/collections/chat_room_keys/records', alice.token, {
      room: room.id,
      user: alice.user.id,
      key_version: 1,
      wrapped_key: fakeWrap('alice'),
      epoch_root: true,
    })
    assert.equal(root.status, 200, JSON.stringify(root.body))

    // --- serwer odfiltrowuje wzmianki spoza pokoju, zostawia `all` i członków ---------------
    const send = async (mentions) => {
      const r = await api('POST', '/api/collections/chat_messages/records', alice.token, {
        room: room.id,
        body: '',
        type: 'text',
        pilgrimage: pilgrimage.id,
        mentions,
        ...cipher(),
        key_version: 1,
      })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      return r.body
    }
    const mixed = await send(['all', bob.user.id, eve.user.id, 'nieistniejace', bob.user.id])
    assert.deepEqual(
      [...mixed.mentions].sort(),
      ['all', bob.user.id].sort(),
      'tylko `all` i członkowie, bez duplikatów',
    )
    const many = await send(Array.from({ length: 80 }, (_, i) => `fake${i}`))
    assert.deepEqual(many.mentions, [], 'obce identyfikatory odrzucone, limit nie przecieka')

    // --- push o wzmiance niesie szyfrogram podglądu tylko wzmiankowanym (ADR-0063 pkt 4) -----
    const onlyBob = await send([bob.user.id])
    const outbox = async (userId) => {
      const r = await api(
        'GET',
        `/api/collections/chat_push_outbox/records?filter=${encodeURIComponent(
          `user="${userId}" && room="${room.id}"`,
        )}&sort=-created&perPage=1`,
        su,
      )
      return r.body.items[0]
    }
    const bobRow = await outbox(bob.user.id)
    assert.equal(bobRow.title, `Wzmianka: ${room.name}`)
    assert.equal(bobRow.body, `Nowa wzmianka w ${room.name}`)
    assert.deepEqual(bobRow.cipher_preview, {
      ciphertext: onlyBob.ciphertext,
      iv: onlyBob.iv,
      version: 1,
      author: alice.user.id,
    })
    const adminRow = await outbox(admin.user.id)
    assert.equal(adminRow.body, 'Nowa wiadomość', 'bez wzmianki: tekst ogólny')
    assert.ok(!adminRow.cipher_preview, 'bez wzmianki: brak szyfrogramu w kolejce')
    const anyRow = await api('GET', '/api/collections/chat_push_outbox/records', bob.token)
    assert.deepEqual(anyRow.body?.items ?? [], [], 'kolejka push niedostępna dla użytkownika')

    const rowsFor = async (messageId) =>
      (
        await api(
          'GET',
          `/api/collections/chat_push_outbox/records?filter=${encodeURIComponent(`message="${messageId}"`)}&perPage=50`,
          su,
        )
      ).body.items
    assert.equal(bobRow.message, onlyBob.id, 'wiersz kolejki wskazuje wiadomość')
    // `@wszyscy`: szyfrogram podglądu dostaje każdy odbiorca (także sztab).
    const allRows = await rowsFor(mixed.id)
    assert.ok(allRows.length >= 2)
    assert.ok(allRows.every((r) => r.cipher_preview?.ciphertext === mixed.ciphertext))
    // Autor wzmiankujący sam siebie nie dostaje pusha.
    const selfMsg = await send([alice.user.id, bob.user.id])
    assert.ok(!(await rowsFor(selfMsg.id)).some((r) => r.user === alice.user.id), 'bez pusha do autora')
    // Wyciszony pokój: wzmianka też nie budzi.
    const mute = await api('POST', '/api/collections/chat_room_prefs/records', bob.token, {
      room: room.id,
      user: bob.user.id,
      muted: true,
    })
    assert.equal(mute.status, 200, JSON.stringify(mute.body))
    const muted = await send([bob.user.id])
    assert.ok(!(await rowsFor(muted.id)).some((r) => r.user === bob.user.id), 'wyciszony bez pusha')
    // Usunięcie wiadomości (nagrobek) zabiera z kolejki jej szyfrogram podglądu.
    const delMsg = await api('POST', `/api/ordynariat/chat/messages/${onlyBob.id}/delete`, alice.token)
    assert.equal(delMsg.status, 200, JSON.stringify(delMsg.body))
    assert.deepEqual(
      (await rowsFor(onlyBob.id)).filter((r) => r.cipher_preview),
      [],
      'po usunięciu brak szyfrogramu w kolejce push',
    )

    // --- grupy wzmianek ---------------------------------------------------------------
    const create = (u, data) =>
      api('POST', '/api/collections/chat_mention_groups/records', u?.token, {
        room: room.id,
        tag: 'autokar-1',
        members: [alice.user.id, bob.user.id],
        ...data,
      })
    assert.equal((await create(alice, {})).status, 403, 'uczestnik nie tworzy grup')
    assert.ok((await create(undefined, {})).status >= 400, 'anonim nie tworzy grup')
    assert.equal((await create(otherAdmin, {})).status, 403, 'admin innej pielgrzymki nie tworzy')
    assert.equal((await create(admin, { tag: 'AB' })).status, 400, 'zły tag')
    assert.equal((await create(admin, { tag: 'all' })).status, 400, 'zarezerwowany tag all')
    assert.equal((await create(admin, { tag: 'wszyscy' })).status, 400, 'zarezerwowany tag wszyscy')
    assert.equal(
      (await create(admin, { members: [alice.user.id, eve.user.id] })).status,
      400,
      'członek spoza pokoju',
    )
    const created = await create(admin, {})
    assert.equal(created.status, 200, JSON.stringify(created.body))
    assert.equal(created.body.created_by, admin.user.id, 'autor ustawia serwer')
    assert.equal((await create(admin, {})).status, 400, 'duplikat (room, tag)')

    const view = (u) => api('GET', `/api/collections/chat_mention_groups/records/${created.body.id}`, u.token)
    assert.equal((await view(bob)).status, 200, 'członek pokoju czyta grupę')
    assert.notEqual((await view(eve)).status, 200, 'obcy nie czyta grupy')
    assert.notEqual((await view(otherAdmin)).status, 200, 'admin innej pielgrzymki nie czyta')

    const patch = (u, data) =>
      api('PATCH', `/api/collections/chat_mention_groups/records/${created.body.id}`, u.token, data)
    assert.equal((await patch(alice, { tag: 'zmiana' })).status, 403, 'uczestnik nie edytuje')
    assert.equal((await patch(admin, { members: [bob.user.id] })).status, 200, 'sztab edytuje')
    const otherRooms = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${other.id}"`)}`,
      su,
    )
    const moved = await patch(admin, { room: otherRooms.body.items[0].id })
    assert.equal(moved.status, 400, 'nie wolno przenieść grupy do innego pokoju')
    const del = (u) =>
      api('DELETE', `/api/collections/chat_mention_groups/records/${created.body.id}`, u.token)
    assert.equal((await del(alice)).status, 403, 'uczestnik nie usuwa')
    assert.equal((await del(admin)).status, 204, 'sztab usuwa')
  } finally {
    await server?.cleanup()
    await sink.stop()
  }
})
