// ADR-0063: usuwanie wiadomości czatu jako nagrobek (PocketBase 0.40.5).
// Twarde DELETE zabronione; usuwa autor albo admin pielgrzymki (poza DM) przez endpoint;
// szyfrogram zostaje w bazie dla superusera, ale API nie zwraca go członkom pokoju.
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

test('czat: usunięcie wiadomości to nagrobek bez szyfrogramu w API (ADR-0063)', async () => {
  const sink = await startSink(1043)
  let server = null
  try {
    server = await ensureTestServer({
      port: 8120,
      env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1043', SMTP_TLS: 'false' },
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
    assert.ok(room, 'pokój pielgrzymki istnieje')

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
    const alice = await loginAs(base, `tomb-alice-${uid()}@example.com`)
    const bob = await loginAs(base, `tomb-bob-${uid()}@example.com`)
    const eve = await loginAs(base, `tomb-eve-${uid()}@example.com`)
    const admin = await loginAs(base, `tomb-admin-${uid()}@example.com`)
    await enroll(alice)
    await enroll(bob)
    const promote = await api('PATCH', `/api/collections/users/records/${admin.user.id}`, su, {
      role: 'admin',
      assigned_pilgrimage: pilgrimage.id,
    })
    assert.equal(promote.status, 200, JSON.stringify(promote.body))

    assert.equal(
      (
        await api('POST', '/api/collections/chat_user_keys/records', alice.token, {
          user: alice.user.id,
          public_key: fakeKey('alice'),
        })
      ).status,
      200,
    )
    const root = await api('POST', '/api/collections/chat_room_keys/records', alice.token, {
      room: room.id,
      user: alice.user.id,
      key_version: 1,
      wrapped_key: fakeWrap('alice-1'),
      epoch_root: true,
    })
    assert.equal(root.status, 200, JSON.stringify(root.body))

    const send = async () => {
      const r = await api('POST', '/api/collections/chat_messages/records', alice.token, {
        room: room.id,
        body: '',
        type: 'text',
        pilgrimage: pilgrimage.id,
        ...cipher(),
        key_version: 1,
      })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      return r.body
    }
    const first = await send()
    const second = await send()
    // Dawna odpowiedź jawna (sprzed E2EE) z kopią cytatu na serwerze.
    const legacyReply = await api('POST', '/api/collections/chat_messages/records', su, {
      room: room.id,
      author: bob.user.id,
      author_name: 'Bob',
      body: 'Stara odpowiedź',
      type: 'text',
      pilgrimage: pilgrimage.id,
      reply_to: first.id,
      reply_preview: 'Jawny cytat rodzica',
    })
    assert.equal(legacyReply.status, 200, JSON.stringify(legacyReply.body))
    const del = (id, token) => api('POST', `/api/ordynariat/chat/messages/${id}/delete`, token, {})

    // --- twarde DELETE zabronione dla ról API --------------------------------
    const hard = await api('DELETE', `/api/collections/chat_messages/records/${first.id}`, alice.token)
    assert.ok(hard.status === 403 || hard.status === 404, `twarde DELETE autora → ${hard.status}`)
    const hardAdmin = await api('DELETE', `/api/collections/chat_messages/records/${first.id}`, admin.token)
    assert.ok(
      hardAdmin.status === 403 || hardAdmin.status === 404,
      `twarde DELETE admina → ${hardAdmin.status}`,
    )

    // --- kto nie może usunąć --------------------------------------------------
    assert.equal((await del(first.id, bob.token)).status, 403, 'członek nie usuwa cudzej wiadomości')
    assert.ok([403, 404].includes((await del(first.id, eve.token)).status), 'osoba spoza pokoju nie usuwa')
    assert.equal((await del(first.id, undefined)).status, 401, 'anonim nie usuwa')
    assert.equal((await del('nieistniejace1', alice.token)).status, 404)

    // --- autor usuwa: nagrobek -------------------------------------------------
    const own = await del(first.id, alice.token)
    assert.equal(own.status, 200, JSON.stringify(own.body))
    const seen = await api('GET', `/api/collections/chat_messages/records/${first.id}`, bob.token)
    assert.equal(seen.status, 200, 'nagrobek zostaje widoczny dla członków')
    assert.ok(seen.body.deleted_at, 'deleted_at ustawione')
    assert.equal(seen.body.deleted_by, alice.user.id)
    assert.ok(!seen.body.ciphertext, 'członek nie dostaje szyfrogramu usuniętej wiadomości')
    assert.ok(!seen.body.iv)
    assert.equal(seen.body.body ?? '', '')
    const list = await api(
      'GET',
      `/api/collections/chat_messages/records?filter=${encodeURIComponent(`room="${room.id}"`)}&perPage=50`,
      bob.token,
    )
    const listed = list.body.items.find((m) => m.id === first.id)
    assert.ok(listed && !listed.ciphertext, 'lista też bez szyfrogramu')
    assert.ok(list.body.items.find((m) => m.id === second.id)?.ciphertext, 'nieusunięta ma szyfrogram')

    const replyAfter = await api('GET', `/api/collections/chat_messages/records/${legacyReply.body.id}`, su)
    assert.equal(replyAfter.body.reply_preview ?? '', '', 'kopia cytatu usuniętej wiadomości znika')

    // --- superuser nadal ma szyfrogram (#350) ------------------------------------
    const asSu = await api('GET', `/api/collections/chat_messages/records/${first.id}`, su)
    assert.equal(asSu.body.ciphertext, first.ciphertext, 'szyfrogram zostaje w bazie')

    // --- powtórne usunięcie jest bezpieczne --------------------------------------
    assert.equal((await del(first.id, alice.token)).status, 200)

    // --- admin pielgrzymki usuwa cudzą wiadomość (poza DM) -----------------------
    const byAdmin = await del(second.id, admin.token)
    assert.equal(byAdmin.status, 200, JSON.stringify(byAdmin.body))
    const after = await api('GET', `/api/collections/chat_messages/records/${second.id}`, su)
    assert.equal(after.body.deleted_by, admin.user.id)

    // --- audyt bez treści -----------------------------------------------------------
    const logs = await api(
      'GET',
      `/api/collections/access_logs/records?filter=${encodeURIComponent(`action="delete_data" && pilgrimage="${pilgrimage.id}"`)}&perPage=50`,
      su,
    )
    const chatLogs = logs.body.items.filter((l) => String(l.details).includes('chat_message'))
    assert.equal(chatLogs.length, 2, 'po jednym wpisie audytu na usunięcie (powtórka bez wpisu)')
    assert.ok(
      chatLogs.every((l) => !String(l.details).includes(first.ciphertext)),
      'audyt bez treści',
    )
  } finally {
    await server?.cleanup()
    await sink.stop()
  }
})
