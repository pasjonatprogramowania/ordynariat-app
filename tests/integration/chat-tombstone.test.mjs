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
    assert.equal((await del(first.id, eve.token)).status, 404, 'osoba spoza pokoju nie usuwa')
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
    const archFilter = `/api/collections/chat_message_archive/records?filter=${encodeURIComponent(`message="${first.id}"`)}`
    const arch = await api('GET', archFilter, su)
    assert.equal(
      arch.body.items?.[0]?.ciphertext,
      first.ciphertext,
      'szyfrogram zostaje w archiwum superusera',
    )
    const asSu = await api('GET', `/api/collections/chat_messages/records/${first.id}`, su)
    assert.equal(asSu.body.ciphertext ?? '', '', 'w wiadomości szyfrogramu już nie ma')
    for (const who of [alice, bob, admin]) {
      const r = await api('GET', archFilter, who.token)
      assert.ok(r.status !== 200 || r.body.items.length === 0, 'archiwum tylko dla superusera (lista)')
      const v = await api(
        'GET',
        `/api/collections/chat_message_archive/records/${arch.body.items[0].id}`,
        who.token,
      )
      assert.notEqual(v.status, 200, 'archiwum tylko dla superusera (rekord)')
    }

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

// Po przeglądzie: wyrocznia filtrów, pliki, wiadomości systemowe, DM, opiekunowie, realtime.
test('czat: nagrobek nie przecieka filtrem, plikiem ani realtime; uprawnienia wg ról (ADR-0063)', async () => {
  const sink = await startSink(1044)
  let server = null
  try {
    server = await ensureTestServer({
      port: 8121,
      env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1044', SMTP_TLS: 'false' },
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
    const roomOf = async (filter) => {
      const r = await api(
        'GET',
        `/api/collections/chat_rooms/records?filter=${encodeURIComponent(filter)}`,
        su,
      )
      return r.body.items[0]
    }
    const enroll = async (u, group) => {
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
        ...(group ? { group } : {}),
      })
      assert.equal(p.status, 200, JSON.stringify(p.body))
    }
    const setUser = async (u, data) => {
      const r = await api('PATCH', `/api/collections/users/records/${u.user.id}`, su, data)
      assert.equal(r.status, 200, JSON.stringify(r.body))
    }
    const keyed = new Set()
    const ensureKey = async (u, roomId) => {
      if (!keyed.has(u.user.id)) {
        await api('POST', '/api/collections/chat_user_keys/records', u.token, {
          user: u.user.id,
          public_key: fakeKey(u.user.id),
        })
        keyed.add(u.user.id)
      }
      const k = await api('POST', '/api/collections/chat_room_keys/records', u.token, {
        room: roomId,
        user: u.user.id,
        key_version: 1,
        wrapped_key: fakeWrap(`${u.user.id}-${roomId}`),
        epoch_root: true,
      })
      assert.equal(k.status, 200, JSON.stringify(k.body))
    }
    const send = async (u, roomId) => {
      const r = await api('POST', '/api/collections/chat_messages/records', u.token, {
        room: roomId,
        body: '',
        type: 'text',
        ...cipher(),
        key_version: 1,
      })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      return r.body
    }
    const del = (id, u) => api('POST', `/api/ordynariat/chat/messages/${id}/delete`, u?.token, {})

    const g1 = await api('POST', '/api/collections/groups/records', su, {
      pilgrimage: pilgrimage.id,
      name: 'G1',
    })
    const g2 = await api('POST', '/api/collections/groups/records', su, {
      pilgrimage: pilgrimage.id,
      name: 'G2',
    })
    const alice = await loginAs(base, `t2-alice-${uid()}@example.com`)
    const bob = await loginAs(base, `t2-bob-${uid()}@example.com`)
    const eve = await loginAs(base, `t2-eve-${uid()}@example.com`)
    const admin = await loginAs(base, `t2-admin-${uid()}@example.com`)
    const otherAdmin = await loginAs(base, `t2-oadmin-${uid()}@example.com`)
    const guard1 = await loginAs(base, `t2-g1-${uid()}@example.com`)
    const guard2 = await loginAs(base, `t2-g2-${uid()}@example.com`)
    const creator = await loginAs(base, `t2-creator-${uid()}@example.com`)
    await enroll(alice, g1.body.id)
    await enroll(bob, g1.body.id)
    await setUser(admin, { role: 'admin', assigned_pilgrimage: pilgrimage.id })
    await setUser(otherAdmin, { role: 'admin', assigned_pilgrimage: other.id })
    await setUser(guard1, { role: 'opiekun', assigned_pilgrimage: pilgrimage.id, guardian_group: g1.body.id })
    await setUser(guard2, { role: 'opiekun', assigned_pilgrimage: pilgrimage.id, guardian_group: g2.body.id })
    await setUser(creator, { role: 'opiekun', assigned_pilgrimage: pilgrimage.id })
    const g3 = await api('POST', '/api/collections/groups/records', su, {
      pilgrimage: pilgrimage.id,
      name: 'G3',
      created_by: creator.user.id,
    })
    await enroll(eve, g3.body.id)
    const pgRoom = await roomOf(`pilgrimage="${pilgrimage.id}" && group=""`)
    const g1Room = await roomOf(`group="${g1.body.id}"`)
    const g3Room = await roomOf(`group="${g3.body.id}"`)
    await ensureKey(alice, pgRoom.id)
    await ensureKey(alice, g1Room.id)
    await ensureKey(eve, g3Room.id)

    // --- wyrocznia filtrów: członek nie odtworzy szyfrogramu nagrobka zapytaniem -------
    const leak = await send(alice, pgRoom.id)
    assert.equal((await del(leak.id, alice)).status, 200)
    const probe = async (filter) => {
      const r = await api(
        'GET',
        `/api/collections/chat_messages/records?filter=${encodeURIComponent(filter)}`,
        bob.token,
      )
      return r.status === 200 ? r.body.items.length : 0
    }
    assert.equal(
      await probe(`id="${leak.id}" && ciphertext="${leak.ciphertext}"`),
      0,
      'filtr po szyfrogramie',
    )
    assert.equal(await probe(`id="${leak.id}" && ciphertext~"${leak.ciphertext.slice(0, 6)}%"`), 0, 'prefiks')
    assert.equal(await probe(`id="${leak.id}" && iv="${leak.iv}"`), 0, 'filtr po IV')

    // --- plik usuniętej wiadomości: nie do pobrania przez członka --------------------------
    const form = new FormData()
    for (const [k, v] of Object.entries({
      room: pgRoom.id,
      body: '',
      type: 'file',
      key_version: '1',
      ...cipher(),
    }))
      form.append(k, v)
    form.append('attachments', new Blob([Buffer.alloc(64, 7)]), 'file0.bin')
    const withFile = await fetch(`${base}/api/collections/chat_messages/records`, {
      method: 'POST',
      headers: { Authorization: alice.token },
      body: form,
    })
    assert.equal(withFile.status, 200, await withFile.clone().text())
    const fileMsg = await withFile.json()
    const fileName = fileMsg.attachments[0]
    assert.ok(fileName, 'nazwa pliku w odpowiedzi autora')
    const download = async () => {
      const t = await api('POST', '/api/files/token', bob.token)
      const r = await fetch(`${base}/api/files/chat_messages/${fileMsg.id}/${fileName}?token=${t.body.token}`)
      return r.status
    }
    assert.equal(await download(), 200, 'przed usunięciem członek pobiera plik')
    assert.equal((await del(fileMsg.id, alice)).status, 200)
    assert.equal(await download(), 404, 'plik nagrobka niedostępny')
    const fileView = await api('GET', `/api/collections/chat_messages/records/${fileMsg.id}`, bob.token)
    assert.ok(!fileView.body.attachments?.length, 'nagrobek bez listy plików')

    // --- realtime: szyfrogram jest wyczyszczony w samej bazie, więc zdarzenie nie ma czego wydać --
    const live = await send(alice, pgRoom.id)
    assert.equal((await del(live.id, alice)).status, 200)
    const liveRow = await api('GET', `/api/collections/chat_messages/records/${live.id}`, su)
    assert.ok(!liveRow.body.ciphertext && !liveRow.body.iv, 'rekord nagrobka bez szyfrogramu w bazie')

    // --- ankieta usuniętej wiadomości: pytanie, opcje i głosy znikają z chat_polls ----------
    const poll = await api('POST', '/api/collections/chat_polls/records', alice.token, {
      room: pgRoom.id,
      question: 'Czy jedziemy autokarem?',
      options: [
        { id: 'o1', text: 'Tak' },
        { id: 'o2', text: 'Nie' },
      ],
      multi: false,
    })
    assert.equal(poll.status, 200, JSON.stringify(poll.body))
    const pollMsg = await api('POST', '/api/collections/chat_messages/records', alice.token, {
      room: pgRoom.id,
      body: '',
      type: 'poll',
      poll: poll.body.id,
    })
    assert.equal(pollMsg.status, 200, JSON.stringify(pollMsg.body))
    const vote = await api('POST', '/api/collections/chat_poll_votes/records', bob.token, {
      poll: poll.body.id,
      option_id: 'o1',
      user: bob.user.id,
    })
    assert.equal(vote.status, 200, JSON.stringify(vote.body))
    assert.equal((await del(pollMsg.body.id, alice)).status, 200)
    const pollAfter = await api('GET', `/api/collections/chat_polls/records/${poll.body.id}`, bob.token)
    assert.ok(!pollAfter.body.question, 'pytanie ankiety usunięte')
    const votesAfter = await api(
      'GET',
      `/api/collections/chat_poll_votes/records?filter=${encodeURIComponent(`poll="${poll.body.id}"`)}`,
      bob.token,
    )
    assert.equal(votesAfter.body.items.length, 0, 'głosy usunięte')

    // --- wiadomość systemowa: nie do usunięcia (także przez jej autora) ------------------
    const sys = await api('POST', '/api/collections/chat_messages/records', su, {
      room: pgRoom.id,
      author: alice.user.id,
      author_name: 'Alice',
      body: 'Sprawdzanie obecności',
      type: 'system',
      system_kind: 'attendance',
      pilgrimage: pilgrimage.id,
    })
    assert.equal(sys.status, 200, JSON.stringify(sys.body))
    assert.equal((await del(sys.body.id, alice)).status, 403, 'autor nie usuwa wiadomości systemowej')
    assert.equal((await del(sys.body.id, admin)).status, 403, 'admin nie usuwa wiadomości systemowej')

    // --- osoby spoza pokoju: dokładnie 404 ---------------------------------------------
    const g1Msg = await send(alice, g1Room.id)
    assert.equal((await del(g1Msg.id, eve)).status, 404, 'uczestnik innej grupy')
    assert.equal((await del(g1Msg.id, otherAdmin)).status, 404, 'admin innej pielgrzymki')
    assert.equal((await del(g1Msg.id, guard2)).status, 404, 'opiekun innej grupy')
    assert.equal((await del(g1Msg.id, guard1)).status, 200, 'opiekun własnej grupy moderuje')

    // --- twórca podgrupy (ADR-0053) moderuje jej czat ------------------------------------
    const g3Msg = await send(eve, g3Room.id)
    assert.equal((await del(g3Msg.id, creator)).status, 200, 'twórca podgrupy moderuje')

    // --- DM: admin jako uczestnik rozmowy nie moderuje cudzej wiadomości -------------------
    await enroll(admin)
    const dm = await api('POST', '/api/ordynariat/chat/direct', alice.token, {
      pilgrimageId: pilgrimage.id,
      recipientUserId: admin.user.id,
    })
    assert.equal(dm.status, 200, JSON.stringify(dm.body))
    await ensureKey(alice, dm.body.id)
    const dmMsg = await send(alice, dm.body.id)
    assert.equal((await del(dmMsg.id, admin)).status, 403, 'brak moderacji w DM')
    assert.equal((await del(dmMsg.id, alice)).status, 200, 'autor usuwa swoją wiadomość w DM')
  } finally {
    await server?.cleanup()
    await sink.stop()
  }
})
