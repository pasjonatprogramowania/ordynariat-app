// ADR-0048: testy integracyjne czatu na PocketBase 0.40.5.
// Sprawdza członkostwo pokoi, tworzenie wiadomości/ankiety bez pola `author`,
// głosowanie (otwarta/zamknięta ankieta, single-choice) oraz brak wycieku
// ankiet/głosów między grupami.
import test from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { startSink } from './_smtp-sink.mjs'
import { loginAs, makePilgrimageApi, superToken, uid } from './_auth.mjs'
import { cipherFields, enc } from './_e2ee.mjs'

test('czat: pokoje, wiadomości, ankiety i głosy (PB 0.40.5)', async () => {
  const sink = await startSink(1039)
  let server = null
  let su = ''
  try {
    server = await ensureTestServer({
      port: 8095,
      env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1039', SMTP_TLS: 'false' },
    })
    const base = server.base
    su = await superToken(base)

    const api = async (method, path, token, body) => {
      const r = await fetch(base + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: token } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const txt = await r.text()
      return { status: r.status, body: txt ? JSON.parse(txt) : null }
    }

    const pilgrimage = await makePilgrimageApi(base, su)
    const groupA = await api('POST', '/api/collections/groups/records', su, {
      pilgrimage: pilgrimage.id,
      name: 'Grupa A',
      color: '#112233',
      sort_order: 1,
    })
    const groupB = await api('POST', '/api/collections/groups/records', su, {
      pilgrimage: pilgrimage.id,
      name: 'Grupa B',
      color: '#445566',
      sort_order: 2,
    })
    assert.equal(groupA.status, 200)
    assert.equal(groupB.status, 200)

    const roomsRes = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(
        `pilgrimage="${pilgrimage.id}"`,
      )}&perPage=50`,
      su,
    )
    assert.equal(roomsRes.status, 200)
    assert.equal(roomsRes.body.items.length, 3, 'backfill + hooki tworzą 3 pokoje')
    const pilgrimageRoom = roomsRes.body.items.find((r) => !r.group)
    const groupARoom = roomsRes.body.items.find((r) => r.group === groupA.body.id)
    const groupBRoom = roomsRes.body.items.find((r) => r.group === groupB.body.id)
    assert.ok(pilgrimageRoom && groupARoom && groupBRoom)

    const u1 = await loginAs(base, `chat-u1-${uid()}@example.com`)
    const u2 = await loginAs(base, `chat-u2-${uid()}@example.com`)
    const participant = await api('POST', '/api/collections/participants/records', su, {
      user: u1.user.id,
      pilgrimage: pilgrimage.id,
      group: groupA.body.id,
      first_name: 'Jan',
      last_name: 'Kowalski',
      email: u1.user.email,
      phone: '600100200',
      consent_processing: true,
      consent_version: '2026-12-14-v2',
      status: 'confirmed',
    })
    assert.equal(participant.status, 200)

    const u1Rooms = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(
        `pilgrimage="${pilgrimage.id}"`,
      )}&perPage=50`,
      u1.token,
    )
    const u2Rooms = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(
        `pilgrimage="${pilgrimage.id}"`,
      )}&perPage=50`,
      u2.token,
    )
    assert.equal(u1Rooms.body.items.length, 2, 'uczestnik widzi pokój pielgrzymki i swojej grupy')
    assert.equal(u2Rooms.body.items.length, 0, 'osoba spoza pielgrzymki nie widzi pokoi')

    // Regresja: cudzy cancelled uczestnik nie moze ukrywac pokoi innym (reguly
    // @collection z `status != "cancelled"` dzialaly globalnie w PocketBase).
    const u3 = await loginAs(base, `chat-u3-${uid()}@example.com`)
    const cancelledOther = await api('POST', '/api/collections/participants/records', su, {
      user: u3.user.id,
      pilgrimage: pilgrimage.id,
      group: groupA.body.id,
      first_name: 'Anna',
      last_name: 'Anulowana',
      email: u3.user.email,
      phone: '600100201',
      consent_processing: true,
      consent_version: '2026-12-14-v2',
      status: 'cancelled',
    })
    assert.equal(cancelledOther.status, 200)
    const u1RoomsAfterCancel = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(
        `pilgrimage="${pilgrimage.id}"`,
      )}&perPage=50`,
      u1.token,
    )
    assert.equal(u1RoomsAfterCancel.body.items.length, 2, 'cudzy cancelled nie ukrywa pokoi u1')
    // Kontrola negatywna: wlasny cancelled zabiera dostep (korelacja warunkow @collection).
    const cancelOwn = await api('PATCH', `/api/collections/participants/records/${participant.body.id}`, su, {
      status: 'cancelled',
    })
    assert.equal(cancelOwn.status, 200)
    const u1RoomsCancelled = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(
        `pilgrimage="${pilgrimage.id}"`,
      )}&perPage=50`,
      u1.token,
    )
    assert.equal(u1RoomsCancelled.body.items.length, 0, 'wlasny cancelled ukrywa pokoje')
    const restoreOwn = await api(
      'PATCH',
      `/api/collections/participants/records/${participant.body.id}`,
      su,
      {
        status: 'confirmed',
      },
    )
    assert.equal(restoreOwn.status, 200)

    const message = await api('POST', '/api/collections/chat_messages/records', u1.token, {
      room: pilgrimageRoom.id,
      ...(await enc(base, su, pilgrimageRoom.id, u1.user.id, 'm1')),
      type: 'text',
      pilgrimage: pilgrimage.id,
      group: '',
      author_name: '',
    })
    assert.equal(message.status, 200, 'K-2: wiadomość bez pola author jest przyjmowana')
    assert.equal(message.body.author, u1.user.id)

    // #715: `created` to tekst ze spacją, a klient liczy kursor w ISO (`T`). Porównanie tekstowe
    // z ISO łapie cały dzień, więc repozytorium normalizuje `before` przed wysłaniem filtra.
    const dayMsgs = []
    for (const tag of ['d1', 'd2', 'd3']) {
      const res = await api('POST', '/api/collections/chat_messages/records', u1.token, {
        room: groupARoom.id,
        ...(await enc(base, su, groupARoom.id, u1.user.id, tag)),
        type: 'text',
        pilgrimage: pilgrimage.id,
        group: groupA.body.id,
        author_name: '',
      })
      assert.equal(res.status, 200, JSON.stringify(res.body))
      dayMsgs.push(res.body)
    }
    const newestIso = new Date(dayMsgs[2].created).toISOString()
    const listBefore = (before) =>
      api(
        'GET',
        `/api/collections/chat_messages/records?filter=${encodeURIComponent(
          `room="${groupARoom.id}" && created < "${before}"`,
        )}&sort=-created&perPage=30`,
        u1.token,
      )
    const isoPage = await listBefore(newestIso)
    assert.equal(
      isoPage.body.items.length,
      3,
      'ISO nie zawęża dnia - to naprawia normalizacja w repozytorium',
    )
    const olderPage = await listBefore(newestIso.replace('T', ' '))
    assert.equal(olderPage.body.items.length, 2, 'before w postaci serwera zwraca dokładnie 2 starsze')
    assert.deepEqual(olderPage.body.items.map((m) => m.id).sort(), [dayMsgs[0].id, dayMsgs[1].id].sort())

    const poll = await api('POST', '/api/collections/chat_polls/records', u1.token, {
      room: pilgrimageRoom.id,
      question: 'Kawa czy herbata?',
      options: [
        { id: 'o1', label: 'Kawa' },
        { id: 'o2', label: 'Herbata' },
      ],
      multi: false,
    })
    assert.equal(poll.status, 200, 'K-2/K-3: ankieta bez pola author jest przyjmowana')
    assert.equal(poll.body.author, u1.user.id)

    const pollMessage = await api('POST', '/api/collections/chat_messages/records', u1.token, {
      room: pilgrimageRoom.id,
      body: 'Kawa czy herbata?',
      type: 'poll',
      poll: poll.body.id,
      pilgrimage: pilgrimage.id,
      group: '',
      author_name: '',
    })
    assert.equal(pollMessage.status, 200)

    const vote = await api('POST', '/api/collections/chat_poll_votes/records', u1.token, {
      poll: poll.body.id,
      option_id: 'o1',
      user: u1.user.id,
    })
    assert.equal(vote.status, 200, 'K-3: głos na otwartą ankietę')

    const secondVote = await api('POST', '/api/collections/chat_poll_votes/records', u1.token, {
      poll: poll.body.id,
      option_id: 'o2',
      user: u1.user.id,
    })
    assert.equal(secondVote.status, 400, 'K-4: drugi głos w ankiecie single-choice odrzucony')

    const outsiderVote = await api('POST', '/api/collections/chat_poll_votes/records', u2.token, {
      poll: poll.body.id,
      option_id: 'o1',
      user: u2.user.id,
    })
    assert.notEqual(outsiderVote.status, 200, 'osoba spoza pokoju nie głosuje')

    const closed = await api('PATCH', `/api/collections/chat_polls/records/${poll.body.id}`, su, {
      closes_at: '2020-01-01 00:00:00.000Z',
    })
    assert.equal(closed.status, 200)
    const closedVote = await api('POST', '/api/collections/chat_poll_votes/records', u1.token, {
      poll: poll.body.id,
      option_id: 'o2',
      user: u1.user.id,
    })
    assert.equal(closedVote.status, 400, 'K-4: głos na zamkniętą ankietę odrzucony')

    const groupBPoll = await api('POST', '/api/collections/chat_polls/records', su, {
      room: groupBRoom.id,
      author: u1.user.id,
      question: 'Ankieta grupy B?',
      options: [
        { id: 'o1', label: 'Tak' },
        { id: 'o2', label: 'Nie' },
      ],
      multi: false,
    })
    assert.equal(groupBPoll.status, 200)
    const groupBVote = await api('POST', '/api/collections/chat_poll_votes/records', su, {
      poll: groupBPoll.body.id,
      option_id: 'o1',
      user: u1.user.id,
    })
    assert.equal(groupBVote.status, 200)

    const listGroupBPolls = await api(
      'GET',
      `/api/collections/chat_polls/records?filter=${encodeURIComponent(
        `room="${groupBRoom.id}"`,
      )}&perPage=10`,
      u1.token,
    )
    const listGroupBVotes = await api(
      'GET',
      `/api/collections/chat_poll_votes/records?filter=${encodeURIComponent(
        `poll="${groupBPoll.body.id}"`,
      )}&perPage=10`,
      u1.token,
    )
    assert.equal(listGroupBPolls.status, 200)
    assert.equal(listGroupBPolls.body.items.length, 0, 'B-3: brak wycieku ankiet innej grupy')
    assert.equal(listGroupBVotes.status, 200)
    assert.equal(listGroupBVotes.body.items.length, 0, 'B-3: brak wycieku głosów innej grupy')

    const reaction = await api('POST', '/api/collections/chat_reactions/records', u1.token, {
      message: message.body.id,
      user: u1.user.id,
      emoji: '🙏',
    })
    assert.equal(reaction.status, 200, 'reakcja członka pokoju')

    // Rola opiekun grupy A: widzi pokój pielgrzymki i pokój grupy A, nie widzi grupy B
    const guardian = await loginAs(base, `chat-guardian-${uid()}@example.com`)
    await api('PATCH', `/api/collections/users/records/${guardian.user.id}`, su, {
      role: 'opiekun',
      assigned_pilgrimage: pilgrimage.id,
      guardian_group: groupA.body.id,
    })
    const guardianRooms = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(
        `pilgrimage="${pilgrimage.id}"`,
      )}&perPage=50`,
      guardian.token,
    )
    assert.equal(guardianRooms.body.items.length, 2, 'opiekun grupy A widzi 2 pokoje')
    const guardianGroupBMsg = await api('POST', '/api/collections/chat_messages/records', guardian.token, {
      room: groupBRoom.id,
      ...(await enc(base, su, groupBRoom.id, guardian.user.id, 'm2')),
      type: 'text',
      pilgrimage: pilgrimage.id,
      group: groupB.body.id,
      author_name: '',
    })
    assert.equal(guardianGroupBMsg.status, 400, 'opiekun grupy A nie może pisać w grupie B')

    // Rola admin pielgrzymki: widzi wszystkie 3 pokoje
    const adminUser = await loginAs(base, `chat-admin-${uid()}@example.com`)
    await api('PATCH', `/api/collections/users/records/${adminUser.user.id}`, su, {
      role: 'admin',
      assigned_pilgrimage: pilgrimage.id,
    })
    const adminRooms = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(
        `pilgrimage="${pilgrimage.id}"`,
      )}&perPage=50`,
      adminUser.token,
    )
    assert.equal(adminRooms.body.items.length, 3, 'admin pielgrzymki widzi wszystkie 3 pokoje')

    // Uczestnik ze statusem cancelled traci dostęp do pokoi
    await api('PATCH', `/api/collections/participants/records/${participant.body.id}`, su, {
      status: 'cancelled',
    })
    const cancelledRooms = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(
        `pilgrimage="${pilgrimage.id}"`,
      )}&perPage=50`,
      u1.token,
    )
    assert.equal(cancelledRooms.body.items.length, 0, 'uczestnik cancelled nie widzi pokoi')

    // B-2 (#525): twarde usunięcie uczestnika z czatem kaskaduje dane i konto atomowo.
    const delParticipant = await api('POST', '/api/ordynariat/delete-participant', adminUser.token, {
      participantId: participant.body.id,
      confirmationName: 'Kowalski',
    })
    assert.equal(delParticipant.status, 200, JSON.stringify(delParticipant.body))
    assert.equal(delParticipant.body.deleted, true)

    const participantAfter = await api(
      'GET',
      `/api/collections/participants/records/${participant.body.id}`,
      su,
    )
    assert.equal(participantAfter.status, 404, 'B-2: rekord uczestnika usunięty')
    const u1After = await api('GET', `/api/collections/users/records/${u1.user.id}`, su)
    assert.equal(u1After.status, 404, 'B-2: rekord użytkownika u1 usunięty')
    const pollAfter = await api('GET', `/api/collections/chat_polls/records/${poll.body.id}`, su)
    assert.equal(pollAfter.status, 404, 'B-2: ankieta u1 usunięta po kaskadzie')
    const groupBPollAfter = await api('GET', `/api/collections/chat_polls/records/${groupBPoll.body.id}`, su)
    assert.equal(groupBPollAfter.status, 404, 'B-2: ankieta u1 w grupie B usunięta po kaskadzie')
    const voteAfter = await api('GET', `/api/collections/chat_poll_votes/records/${vote.body.id}`, su)
    assert.equal(voteAfter.status, 404, 'B-2: głos u1 usunięty')
    const groupBVoteAfter = await api(
      'GET',
      `/api/collections/chat_poll_votes/records/${groupBVote.body.id}`,
      su,
    )
    assert.equal(groupBVoteAfter.status, 404, 'B-2: głos u1 w grupie B usunięty')
    const reactionAfter = await api('GET', `/api/collections/chat_reactions/records/${reaction.body.id}`, su)
    assert.equal(reactionAfter.status, 404, 'B-2: reakcja u1 usunięta')

    const msgAfter = await api('GET', `/api/collections/chat_messages/records/${message.body.id}`, su)
    assert.equal(msgAfter.status, 200, 'B-2: nagrobek wiadomości zostaje (ADR-0063)')
    assert.ok(msgAfter.body.deleted_at, 'B-2: deleted_at ustawione')
    assert.equal(msgAfter.body.deleted_by, adminUser.user.id)
    assert.equal(msgAfter.body.body ?? '', '', 'B-2: treść wiadomości wyczyszczona')
    assert.equal(msgAfter.body.ciphertext ?? '', '', 'B-2: szyfrogram wyczyszczony')
    assert.equal(msgAfter.body.iv ?? '', '', 'B-2: IV wyczyszczone')
    assert.equal(msgAfter.body.author ?? '', '', 'B-2: relacja autora wyczyszczona z usuniętym kontem')
    const pollMsgAfter = await api('GET', `/api/collections/chat_messages/records/${pollMessage.body.id}`, su)
    assert.equal(pollMsgAfter.status, 200)
    assert.ok(pollMsgAfter.body.deleted_at, 'B-2: wiadomość ankiety to nagrobek')
    assert.equal(pollMsgAfter.body.body ?? '', '', 'B-2: treść wiadomości ankiety wyczyszczona')

    const archAfter = await api(
      'GET',
      `/api/collections/chat_message_archive/records?filter=${encodeURIComponent(`message="${message.body.id}"`)}`,
      su,
    )
    assert.equal(archAfter.status, 200)
    assert.equal(
      archAfter.body.items?.[0]?.ciphertext,
      message.body.ciphertext,
      'B-2: szyfrogram w archiwum superusera',
    )
  } finally {
    if (server) await server.cleanup()
    await sink.stop()
  }
})

test('czat v2 (ADR-0049): admin grupy, izolacja DM, katalog RODO, przypięcia, cytaty i wyciszenie', async () => {
  const sink = await startSink(1040)
  let server = null
  let su = ''
  try {
    server = await ensureTestServer({
      port: 8096,
      env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1040', SMTP_TLS: 'false' },
    })
    const base = server.base
    su = await superToken(base)

    const api = async (method, path, token, body) => {
      const r = await fetch(base + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: token } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const txt = await r.text()
      return { status: r.status, body: txt ? JSON.parse(txt) : null }
    }

    const pilgrimage = await makePilgrimageApi(base, su)
    await api('PATCH', `/api/collections/pilgrimages/records/${pilgrimage.id}`, su, {
      contact_phone: '+48221002030',
    })

    const g1 = await api('POST', '/api/collections/groups/records', su, {
      pilgrimage: pilgrimage.id,
      name: 'Grupa Pierwsza',
      color: '#112233',
      sort_order: 1,
      leader_phone: '+48500600700',
    })
    const g2 = await api('POST', '/api/collections/groups/records', su, {
      pilgrimage: pilgrimage.id,
      name: 'Grupa Druga',
      color: '#445566',
      sort_order: 2,
    })
    assert.equal(g1.status, 200)
    assert.equal(g2.status, 200)

    const adminUser = await loginAs(base, `chat2-admin-${uid()}@example.com`)
    await api('PATCH', `/api/collections/users/records/${adminUser.user.id}`, su, {
      role: 'admin',
      assigned_pilgrimage: pilgrimage.id,
      name: 'Organizator Jan',
    })
    const superUser = await loginAs(base, `chat2-su-${uid()}@example.com`)
    await api('PATCH', `/api/collections/users/records/${superUser.user.id}`, su, {
      role: 'superadmin',
      is_superadmin: true,
      name: 'Super Admin',
    })
    const guardian = await loginAs(base, `chat2-opiekun-${uid()}@example.com`)
    await api('PATCH', `/api/collections/users/records/${guardian.user.id}`, su, {
      role: 'opiekun',
      assigned_pilgrimage: pilgrimage.id,
      guardian_group: g1.body.id,
      name: 'Ks. Marek',
    })

    // (a) Admin widzi wszystkie grupy + nowo utworzoną grupę automatycznie
    const roomsBefore = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pilgrimage.id}"`)}&perPage=50`,
      adminUser.token,
    )
    assert.equal(roomsBefore.status, 200)
    assert.equal(roomsBefore.body.items.length, 3, 'admin widzi pielgrzymkę + G1 + G2')

    const g3 = await api('POST', '/api/collections/groups/records', su, {
      pilgrimage: pilgrimage.id,
      name: 'Grupa Trzecia',
      color: '#778899',
      sort_order: 3,
    })
    assert.equal(g3.status, 200)

    const roomsAfter = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pilgrimage.id}"`)}&perPage=50`,
      adminUser.token,
    )
    assert.equal(roomsAfter.body.items.length, 4, 'admin widzi nową grupę G3 automatycznie')
    const pgRoom = roomsAfter.body.items.find((r) => !r.group)
    const g1Room = roomsAfter.body.items.find((r) => r.group === g1.body.id)
    const g3Room = roomsAfter.body.items.find((r) => r.group === g3.body.id)
    assert.ok(pgRoom && g1Room && g3Room)

    const adminWriteG3 = await api('POST', '/api/collections/chat_messages/records', adminUser.token, {
      room: g3Room.id,
      ...(await enc(base, su, g3Room.id, adminUser.user.id, 'm3')),
      type: 'text',
      pilgrimage: pilgrimage.id,
      group: g3.body.id,
      author_name: '',
    })
    assert.equal(adminWriteG3.status, 200, 'admin automatycznie pisze w nowo utworzonej grupie G3')

    // Uczestnicy p1 (G1 z prywatnym telefonem), p2 (G2), p3 (G2), outsider
    const p1 = await loginAs(base, `chat2-p1-${uid()}@example.com`)
    const p2 = await loginAs(base, `chat2-p2-${uid()}@example.com`)
    const p3 = await loginAs(base, `chat2-p3-${uid()}@example.com`)
    const outsider = await loginAs(base, `chat2-out-${uid()}@example.com`)

    for (const [u, grp, fn, ln, ph] of [
      [p1, g1.body.id, 'Jan', 'Kowalski', '601999888'],
      [p2, g2.body.id, 'Anna', 'Nowak', '602777666'],
      [p3, g2.body.id, 'Piotr', 'Zieliński', '603555444'],
    ]) {
      const part = await api('POST', '/api/collections/participants/records', su, {
        user: u.user.id,
        pilgrimage: pilgrimage.id,
        group: grp,
        first_name: fn,
        last_name: ln,
        email: u.user.email,
        phone: ph,
        consent_processing: true,
        consent_version: '2026-12-14-v2',
        status: 'confirmed',
      })
      assert.equal(part.status, 200)
    }

    // (c) Katalog RODO /api/ordynariat/chat/directory
    const outDir = await api(
      'GET',
      `/api/ordynariat/chat/directory?pilgrimage=${encodeURIComponent(pilgrimage.id)}`,
      outsider.token,
    )
    assert.equal(outDir.status, 403, 'outsider nie ma dostępu do katalogu pielgrzymki')

    const p1Dir = await api(
      'GET',
      `/api/ordynariat/chat/directory?pilgrimage=${encodeURIComponent(pilgrimage.id)}`,
      p1.token,
    )
    assert.equal(p1Dir.status, 200)
    assert.equal(p1Dir.body.pilgrimagePhone, '+48221002030')
    assert.equal(p1Dir.body.groupPhones[g1.body.id], '+48500600700')
    const p2Entry = p1Dir.body.items.find((x) => x.userId === p2.user.id)
    assert.ok(p2Entry, 'katalog zawiera p2')
    assert.equal(p2Entry.displayName, 'Anna N.', 'inicjał nazwiska zamiast pełnego nazwiska')
    assert.equal(p2Entry.contactPhone, '', 'prywatny numer uczestnika ukryty wg RODO')
    assert.equal('email' in p2Entry, false, 'brak pola email w katalogu')

    // (b) Rozmowa 1-na-1 (direct) i ścisła izolacja (nawet admin i superadmin z users nie widzą)
    const dm1 = await api('POST', '/api/ordynariat/chat/direct', p1.token, {
      pilgrimageId: pilgrimage.id,
      recipientUserId: p2.user.id,
    })
    assert.equal(dm1.status, 200)
    assert.equal(dm1.body.room_type, 'direct')
    const dm2 = await api('POST', '/api/ordynariat/chat/direct', p2.token, {
      pilgrimageId: pilgrimage.id,
      recipientUserId: p1.user.id,
    })
    assert.equal(dm2.status, 200)
    assert.equal(dm2.body.id, dm1.body.id, 'idempotentne otwieranie tej samej pary DM')

    const dmMsg = await api('POST', '/api/collections/chat_messages/records', p1.token, {
      room: dm1.body.id,
      ...(await enc(base, su, dm1.body.id, p1.user.id, 'm4')),
      type: 'text',
      pilgrimage: pilgrimage.id,
      group: '',
      author_name: '',
    })
    assert.equal(dmMsg.status, 200)

    const dmPin = await api('POST', '/api/collections/chat_pins/records', p1.token, {
      room: dm1.body.id,
      message: dmMsg.body.id,
      pilgrimage: pilgrimage.id,
      kind: 'pin',
      body: 'Przypięta wiadomość DM',
    })
    assert.equal(dmPin.status, 200)

    for (const [label, tok] of [
      ['p1', p1.token],
      ['p2', p2.token],
    ]) {
      const viewSelfDm = await api('GET', `/api/collections/chat_rooms/records/${dm1.body.id}`, tok)
      assert.equal(viewSelfDm.status, 200, `${label} widzi własny pokój DM`)
      const listSelfDm = await api(
        'GET',
        `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pilgrimage.id}"`)}&perPage=50`,
        tok,
      )
      assert.ok(
        listSelfDm.body.items.some((r) => r.id === dm1.body.id),
        `${label} widzi pokój DM na liście pokoi`,
      )
      const listSelfMsgs = await api(
        'GET',
        `/api/collections/chat_messages/records?filter=${encodeURIComponent(`room="${dm1.body.id}"`)}`,
        tok,
      )
      assert.equal(listSelfMsgs.body.items.length, 1, `${label} widzi wiadomość w swoim DM`)
      const listSelfPins = await api(
        'GET',
        `/api/collections/chat_pins/records?filter=${encodeURIComponent(`room="${dm1.body.id}"`)}`,
        tok,
      )
      assert.equal(listSelfPins.body.items.length, 1, `${label} widzi przypięcie w swoim DM`)
    }

    for (const [label, tok] of [
      ['p3', p3.token],
      ['opiekun', guardian.token],
      ['admin', adminUser.token],
      ['superadmin', superUser.token],
    ]) {
      const viewDm = await api('GET', `/api/collections/chat_rooms/records/${dm1.body.id}`, tok)
      assert.equal(viewDm.status, 404, `${label} nie może podejrzeć cudzego DM`)
      const listDmMsgs = await api(
        'GET',
        `/api/collections/chat_messages/records?filter=${encodeURIComponent(`room="${dm1.body.id}"`)}`,
        tok,
      )
      assert.equal(listDmMsgs.body.items.length, 0, `${label} nie widzi wiadomości z cudzego DM`)
      const listDmPins = await api(
        'GET',
        `/api/collections/chat_pins/records?filter=${encodeURIComponent(`room="${dm1.body.id}"`)}`,
        tok,
      )
      assert.equal(listDmPins.body.items.length, 0, `${label} nie widzi przypięć z cudzego DM`)
      const writeDm = await api('POST', '/api/collections/chat_messages/records', tok, {
        room: dm1.body.id,
        ...cipherFields('intruder'),
        type: 'text',
        pilgrimage: pilgrimage.id,
        group: '',
        author_name: '',
      })
      assert.equal(writeDm.status, 400, `${label} nie może pisać do cudzego DM`)
    }

    // (e) Cytowanie (reply_to) + wzmianki (@all) oraz blokada fałszywej wiadomości system
    const p1PgMsg = await api('POST', '/api/collections/chat_messages/records', p1.token, {
      room: pgRoom.id,
      ...(await enc(base, su, pgRoom.id, p1.user.id, 'm5')),
      type: 'text',
      pilgrimage: pilgrimage.id,
      group: '',
      author_name: '',
    })
    assert.equal(p1PgMsg.status, 200)

    const p2Reply = await api('POST', '/api/collections/chat_messages/records', p2.token, {
      room: pgRoom.id,
      ...(await enc(base, su, pgRoom.id, p2.user.id, 'm6')),
      type: 'text',
      pilgrimage: pilgrimage.id,
      group: '',
      author_name: '',
      mentions: ['all'],
      reply_to: p1PgMsg.body.id,
    })
    assert.equal(p2Reply.status, 200)
    assert.equal(p2Reply.body.reply_to, p1PgMsg.body.id)
    assert.equal(p2Reply.body.reply_author_name, 'Jan K.')
    assert.equal(p2Reply.body.reply_preview, '', 'ADR-0060: podgląd cytatu uzupełnia klient po odszyfrowaniu')
    assert.deepEqual(p2Reply.body.mentions, ['all'])

    const crossRoomReply = await api('POST', '/api/collections/chat_messages/records', p1.token, {
      room: pgRoom.id,
      ...(await enc(base, su, pgRoom.id, p1.user.id, 'm7')),
      type: 'text',
      pilgrimage: pilgrimage.id,
      group: '',
      author_name: '',
      reply_to: dmMsg.body.id,
    })
    assert.equal(crossRoomReply.status, 400, 'cytat z innego pokoju odrzucony')

    const forgedSystem = await api('POST', '/api/collections/chat_messages/records', p1.token, {
      room: pgRoom.id,
      body: 'Fałszywy komunikat',
      type: 'system',
      pilgrimage: pilgrimage.id,
      group: '',
    })
    assert.equal(forgedSystem.status, 400, 'klient nie może tworzyć wiadomości type=system')

    // (d) Udostępnienie historii (staff ok -> system msg, zwykły uczestnik -> 403)
    const p1Share = await api('POST', `/api/ordynariat/chat/rooms/${pgRoom.id}/share-history`, p1.token, {
      recipientName: 'Ks. Jan',
    })
    assert.equal(p1Share.status, 403, 'zwykły uczestnik nie może wywołać share-history')

    const adminShare = await api(
      'POST',
      `/api/ordynariat/chat/rooms/${pgRoom.id}/share-history`,
      adminUser.token,
      { recipientName: 'Anna N.', limit: 5 },
    )
    assert.equal(adminShare.status, 200)
    assert.equal(adminShare.body.ok, true)
    assert.ok(adminShare.body.messageId)
    const sysMsg = await api(
      'GET',
      `/api/collections/chat_messages/records/${adminShare.body.messageId}`,
      p1.token,
    )
    assert.equal(sysMsg.status, 200)
    assert.equal(sysMsg.body.type, 'system')
    assert.equal(sysMsg.body.system_kind, 'history_shared')

    // (f) chat_pins + delete rules (zwykły p2 nie usuwa cudzego, admin usuwa)
    const futureIso = new Date(Date.now() + 24 * 3600 * 1000).toISOString().replace('T', ' ')
    const forbiddenAnnouncement = await api('POST', '/api/collections/chat_pins/records', p1.token, {
      room: g1Room.id,
      pilgrimage: pilgrimage.id,
      kind: 'announcement',
      title: 'Fałszywe ogłoszenie',
      body: 'Nie powinno powstać',
    })
    assert.notEqual(forbiddenAnnouncement.status, 200)

    const pinCreated = await api('POST', '/api/collections/chat_pins/records', adminUser.token, {
      room: g1Room.id,
      pilgrimage: pilgrimage.id,
      kind: 'announcement',
      title: 'Zbiórka Grupy 1',
      body: 'Przy bramie nr 3',
      expires_at: futureIso,
    })
    assert.equal(pinCreated.status, 200)

    // (f1) chat_pins.updateRule: opiekun edytuje przypięcie własnej grupy,
    // ale nie obcej; zwykły członek nie edytuje cudzego wpisu.
    const guardianOwnPin = await api(
      'PATCH',
      `/api/collections/chat_pins/records/${pinCreated.body.id}`,
      guardian.token,
      { body: 'Przy bramie nr 4' },
    )
    assert.equal(guardianOwnPin.status, 200, 'opiekun własnej grupy może edytować przypięcie')

    const p2PatchPin = await api(
      'PATCH',
      `/api/collections/chat_pins/records/${pinCreated.body.id}`,
      p2.token,
      { body: 'Nieautoryzowana zmiana' },
    )
    assert.ok(![200, 204].includes(p2PatchPin.status), 'zwykły członek nie edytuje cudzego przypięcia')

    const g2Room = roomsAfter.body.items.find((r) => r.group === g2.body.id)
    const g2Pin = await api('POST', '/api/collections/chat_pins/records', adminUser.token, {
      room: g2Room.id,
      pilgrimage: pilgrimage.id,
      kind: 'announcement',
      body: 'Ogłoszenie Grupy Drugiej',
    })
    assert.equal(g2Pin.status, 200)
    const guardianForeignPin = await api(
      'PATCH',
      `/api/collections/chat_pins/records/${g2Pin.body.id}`,
      guardian.token,
      { body: 'Niedozwolona zmiana' },
    )
    assert.ok(![200, 204].includes(guardianForeignPin.status), 'opiekun nie edytuje przypięcia obcej grupy')

    const p2DeletePin = await api(
      'DELETE',
      `/api/collections/chat_pins/records/${pinCreated.body.id}`,
      p2.token,
    )
    assert.notEqual(p2DeletePin.status, 200)
    assert.notEqual(p2DeletePin.status, 204)

    const adminDeletePin = await api(
      'DELETE',
      `/api/collections/chat_pins/records/${pinCreated.body.id}`,
      adminUser.token,
    )
    assert.equal(adminDeletePin.status, 204, 'admin może usunąć ogłoszenie w pokoju grupy')

    // (g) chat_room_prefs: wyciszenie tłumi kolejkę push dla p2
    const mutePref = await api('POST', '/api/collections/chat_room_prefs/records', p2.token, {
      room: pgRoom.id,
      user: p2.user.id,
      muted: true,
    })
    assert.equal(mutePref.status, 200)

    const pushBeforeP2 = await api(
      'GET',
      `/api/collections/chat_push_outbox/records?filter=${encodeURIComponent(`room="${pgRoom.id}" && user="${p2.user.id}"`)}`,
      su,
    )
    const countP2Before = pushBeforeP2.body.items.length

    const p1NotifyMsg = await api('POST', '/api/collections/chat_messages/records', p1.token, {
      room: pgRoom.id,
      ...(await enc(base, su, pgRoom.id, p1.user.id, 'm8')),
      type: 'text',
      pilgrimage: pilgrimage.id,
      group: '',
      author_name: '',
    })
    assert.equal(p1NotifyMsg.status, 200)

    const pushAfterP2 = await api(
      'GET',
      `/api/collections/chat_push_outbox/records?filter=${encodeURIComponent(`room="${pgRoom.id}" && user="${p2.user.id}"`)}`,
      su,
    )
    assert.equal(pushAfterP2.body.items.length, countP2Before, 'wyciszenie p2 tłumi nowy push')

    const pushAfterAdmin = await api('GET', `/api/collections/chat_messages/records?perPage=1`, su)
    assert.equal(pushAfterAdmin.status, 200)

    const pushBoxAdmin = await api(
      'GET',
      `/api/collections/chat_push_outbox/records?filter=${encodeURIComponent(`room="${pgRoom.id}" && user="${adminUser.user.id}"`)}`,
      su,
    )
    assert.ok(pushBoxAdmin.body.items.length >= 1, 'niewyciszony admin dostaje wpis w push outbox')

    // (h) Załączniki E2E (ADR-0062): plik szyfrowany na urządzeniu, w magazynie tylko `file<i>.bin` bez typu i nazwy.
    const uploadAttachments = async (files, withCipher) => {
      const form = new FormData()
      form.append('room', g1Room.id)
      form.append('pilgrimage', pilgrimage.id)
      form.append('group', g1.id)
      form.append('type', 'file')
      if (withCipher)
        for (const [k, v] of Object.entries(await enc(base, su, g1Room.id, p1.user.id, 'upload')))
          form.append(k, String(v))
      for (const [blob, name] of files) form.append('attachments', blob, name)
      const res = await fetch(`${base}/api/collections/chat_messages/records`, {
        method: 'POST',
        headers: { Authorization: p1.token },
        body: form,
      })
      return { status: res.status, body: await res.json() }
    }
    const sealed = (tag) => new Blob([`ct-${tag}-${'x'.repeat(64)}`], { type: 'application/octet-stream' })

    const plainUpload = await uploadAttachments(
      [[new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'instrukcja.pdf']],
      false,
    )
    assert.equal(plainUpload.status, 400, 'jawny załącznik bez szyfrogramu (stary klient) odrzucony')
    assert.match(JSON.stringify(plainUpload.body), /Zaktualizuj aplikację/)

    const namedUpload = await uploadAttachments([[sealed('a'), 'mapa.png']], true)
    assert.equal(namedUpload.status, 400, 'załącznik o nazwie innej niż .bin (jawna nazwa pliku) odrzucony')

    const uploadRes = await uploadAttachments(
      Array.from({ length: 7 }, (_, i) => [sealed(i), `file${i}.bin`]),
      true,
    )
    assert.equal(uploadRes.status, 200, JSON.stringify(uploadRes.body))
    const uploadedMsg = uploadRes.body
    assert.equal(
      uploadedMsg.attachments.length,
      7,
      'wszystkie 7 zaszyfrowanych załączników zapisane w rekordzie',
    )
    for (const name of uploadedMsg.attachments) assert.match(name, /^file\d+_[a-z0-9]{10}\.bin$/)

    // (i) Dokumenty pielgrzymki (E11-12): wieloformatowe pliki (DOCX, PNG, MP3) oraz link zewnętrzny
    for (const [docName, fileName, mime, bytes] of [
      [
        'Informator DOCX',
        'informator.docx',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'PK\x03\x04-docx',
      ],
      ['Mapa obozu PNG', 'mapa.png', 'image/png', new Uint8Array([137, 80, 78, 71])],
      ['Nagranie MP3', 'konferencja.mp3', 'audio/mpeg', 'ID3-mp3'],
    ]) {
      const docForm = new FormData()
      docForm.append('pilgrimage', pilgrimage.id)
      docForm.append('name', docName)
      docForm.append('file_url', 'https://example.org/materialy')
      docForm.append('is_published', 'true')
      docForm.append('file', new Blob([bytes], { type: mime }), fileName)
      const docRes = await fetch(`${base}/api/collections/pilgrimage_documents/records`, {
        method: 'POST',
        headers: { Authorization: adminUser.token },
        body: docForm,
      })
      assert.equal(docRes.status, 200, `pilgrimage_documents przyjmuje ${fileName}`)
      const savedDoc = await docRes.json()
      assert.ok(savedDoc.file.length > 0, `zapisano plik ${fileName}`)
      assert.equal(savedDoc.file_url, 'https://example.org/materialy')
    }
  } finally {
    if (server) await server.cleanup()
    await sink.stop()
  }
})

test('czat RODO (#525): delete-participant kaskaduje czat, blokuje obcą pielgrzymkę i jest atomowy', async () => {
  const sink = await startSink(1047)
  let server = null
  try {
    server = await ensureTestServer({
      port: 8132,
      env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1047', SMTP_TLS: 'false' },
    })
    const base = server.base
    const su = await superToken(base)
    const api = async (method, path, token, body) => {
      const r = await fetch(base + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: token } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const txt = await r.text()
      return { status: r.status, body: txt ? JSON.parse(txt) : null }
    }

    const pgA = await makePilgrimageApi(base, su, { name: 'Pielgrzymka A' })
    const pgB = await makePilgrimageApi(base, su, { name: 'Pielgrzymka B' })
    const roomsA = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pgA.id}"`)}&perPage=50`,
      su,
    )
    const roomA = roomsA.body.items.find((r) => !r.group)
    assert.ok(roomA, 'pokój pielgrzymki A istnieje')

    const adminA = await loginAs(base, `del-admin-${uid()}@example.com`)
    const promote = await api('PATCH', `/api/collections/users/records/${adminA.user.id}`, su, {
      role: 'admin',
      assigned_pilgrimage: pgA.id,
    })
    assert.equal(promote.status, 200, JSON.stringify(promote.body))

    const uA = await loginAs(base, `del-a-${uid()}@example.com`)
    const partA = await api('POST', '/api/collections/participants/records', su, {
      user: uA.user.id,
      pilgrimage: pgA.id,
      first_name: 'Jan',
      last_name: 'Testowy',
      email: uA.user.email,
      phone: '600100200',
      consent_processing: true,
      consent_version: '2026-12-14-v2',
      status: 'confirmed',
    })
    assert.equal(partA.status, 200, JSON.stringify(partA.body))

    const uB = await loginAs(base, `del-b-${uid()}@example.com`)
    const partB = await api('POST', '/api/collections/participants/records', su, {
      user: uB.user.id,
      pilgrimage: pgB.id,
      first_name: 'Anna',
      last_name: 'Obca',
      email: uB.user.email,
      phone: '600100201',
      consent_processing: true,
      consent_version: '2026-12-14-v2',
      status: 'confirmed',
    })
    assert.equal(partB.status, 200, JSON.stringify(partB.body))

    // Negatywny: admin pielgrzymki A nie usuwa uczestnika pielgrzymki B.
    const denied = await api('POST', '/api/ordynariat/delete-participant', adminA.token, {
      participantId: partB.body.id,
      confirmationName: 'Obca',
    })
    assert.equal(denied.status, 403)
    assert.equal(
      (await api('GET', `/api/collections/participants/records/${partB.body.id}`, su)).status,
      200,
      'uczestnik obcej pielgrzymki zostaje',
    )
    assert.equal(
      (await api('GET', `/api/collections/users/records/${uB.user.id}`, su)).status,
      200,
      'konto uczestnika obcej pielgrzymki zostaje',
    )

    const message = await api('POST', '/api/collections/chat_messages/records', uA.token, {
      room: roomA.id,
      ...(await enc(base, su, roomA.id, uA.user.id, 'delete-a')),
      type: 'text',
      pilgrimage: pgA.id,
      group: '',
      author_name: '',
    })
    assert.equal(message.status, 200, JSON.stringify(message.body))
    const poll = await api('POST', '/api/collections/chat_polls/records', uA.token, {
      room: roomA.id,
      question: 'Kawa czy herbata?',
      options: [
        { id: 'o1', label: 'Kawa' },
        { id: 'o2', label: 'Herbata' },
      ],
      multi: false,
    })
    assert.equal(poll.status, 200, JSON.stringify(poll.body))
    const pollMessage = await api('POST', '/api/collections/chat_messages/records', uA.token, {
      room: roomA.id,
      body: 'Kawa czy herbata?',
      type: 'poll',
      poll: poll.body.id,
      pilgrimage: pgA.id,
      group: '',
      author_name: '',
    })
    assert.equal(pollMessage.status, 200, JSON.stringify(pollMessage.body))
    const vote = await api('POST', '/api/collections/chat_poll_votes/records', uA.token, {
      poll: poll.body.id,
      option_id: 'o1',
      user: uA.user.id,
    })
    assert.equal(vote.status, 200, JSON.stringify(vote.body))
    const reaction = await api('POST', '/api/collections/chat_reactions/records', uA.token, {
      message: message.body.id,
      user: uA.user.id,
      emoji: '🙏',
    })
    assert.equal(reaction.status, 200, JSON.stringify(reaction.body))

    // Atomowość: kolizja unikalnego archiwum przerywa transakcję i nic nie znika.
    const blocker = await api('POST', '/api/collections/chat_message_archive/records', su, {
      message: message.body.id,
      ciphertext: message.body.ciphertext,
      iv: message.body.iv,
      key_version: message.body.key_version,
    })
    assert.equal(blocker.status, 200, JSON.stringify(blocker.body))
    const failed = await api('POST', '/api/ordynariat/delete-participant', adminA.token, {
      participantId: partA.body.id,
      confirmationName: 'Testowy',
    })
    assert.equal(failed.status, 500)
    assert.equal(
      (await api('GET', `/api/collections/participants/records/${partA.body.id}`, su)).status,
      200,
      'po błędzie uczestnik zostaje',
    )
    assert.equal(
      (await api('GET', `/api/collections/users/records/${uA.user.id}`, su)).status,
      200,
      'po błędzie konto zostaje',
    )
    const msgBefore = await api('GET', `/api/collections/chat_messages/records/${message.body.id}`, su)
    assert.equal(msgBefore.body.deleted_at ?? '', '', 'po błędzie wiadomość nie jest nagrobkiem')
    assert.equal(msgBefore.body.ciphertext, message.body.ciphertext)
    assert.equal(
      (await api('GET', `/api/collections/chat_polls/records/${poll.body.id}`, su)).status,
      200,
      'po błędzie ankieta zostaje',
    )
    assert.equal(
      (await api('GET', `/api/collections/chat_poll_votes/records/${vote.body.id}`, su)).status,
      200,
      'po błędzie głos zostaje',
    )
    assert.equal(
      (await api('GET', `/api/collections/chat_reactions/records/${reaction.body.id}`, su)).status,
      200,
      'po błędzie reakcja zostaje',
    )

    await api('DELETE', `/api/collections/chat_message_archive/records/${blocker.body.id}`, su)
    const deleted = await api('POST', '/api/ordynariat/delete-participant', adminA.token, {
      participantId: partA.body.id,
      confirmationName: 'Testowy',
    })
    assert.equal(deleted.status, 200, JSON.stringify(deleted.body))
    assert.equal(deleted.body.deleted, true)

    assert.equal(
      (await api('GET', `/api/collections/participants/records/${partA.body.id}`, su)).status,
      404,
      'rekord uczestnika usunięty',
    )
    assert.equal(
      (await api('GET', `/api/collections/users/records/${uA.user.id}`, su)).status,
      404,
      'konto uczestnika usunięte',
    )
    assert.equal(
      (await api('GET', `/api/collections/chat_polls/records/${poll.body.id}`, su)).status,
      404,
      'ankieta usunięta',
    )
    assert.equal(
      (await api('GET', `/api/collections/chat_poll_votes/records/${vote.body.id}`, su)).status,
      404,
      'głos usunięty',
    )
    assert.equal(
      (await api('GET', `/api/collections/chat_reactions/records/${reaction.body.id}`, su)).status,
      404,
      'reakcja usunięta',
    )

    const msgAfter = await api('GET', `/api/collections/chat_messages/records/${message.body.id}`, su)
    assert.equal(msgAfter.status, 200, 'nagrobek wiadomości zostaje')
    assert.ok(msgAfter.body.deleted_at, 'deleted_at ustawione')
    assert.equal(msgAfter.body.deleted_by, adminA.user.id)
    assert.equal(msgAfter.body.body ?? '', '')
    assert.equal(msgAfter.body.ciphertext ?? '', '')
    assert.equal(msgAfter.body.iv ?? '', '')
    assert.equal(msgAfter.body.author ?? '', '', 'relacja autora wyczyszczona')
    const pollMsgAfter = await api('GET', `/api/collections/chat_messages/records/${pollMessage.body.id}`, su)
    assert.equal(pollMsgAfter.status, 200)
    assert.ok(pollMsgAfter.body.deleted_at, 'wiadomość ankiety to nagrobek')
    assert.equal(pollMsgAfter.body.body ?? '', '')

    const arch = await api(
      'GET',
      `/api/collections/chat_message_archive/records?filter=${encodeURIComponent(`message="${message.body.id}"`)}`,
      su,
    )
    assert.equal(arch.status, 200)
    assert.equal(arch.body.items.length, 1)
    assert.equal(arch.body.items[0].ciphertext, message.body.ciphertext)
  } finally {
    if (server) await server.cleanup()
    await sink.stop()
  }
})

test('czat RODO (#525): delete-participant kaskaduje sprawdzanie obecności dla opiekuna', async () => {
  const sink = await startSink(1048)
  let server = null
  try {
    server = await ensureTestServer({
      port: 8133,
      env: { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1048', SMTP_TLS: 'false' },
    })
    const base = server.base
    const su = await superToken(base)
    const api = async (method, path, token, body) => {
      const r = await fetch(base + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: token } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const txt = await r.text()
      return { status: r.status, body: txt ? JSON.parse(txt) : null }
    }

    const pg = await makePilgrimageApi(base, su, { name: 'Pielgrzymka Obecność' })
    const group = await api('POST', '/api/collections/groups/records', su, {
      pilgrimage: pg.id,
      name: 'Grupa Obecność',
    })
    assert.equal(group.status, 200, JSON.stringify(group.body))

    const rooms = await api(
      'GET',
      `/api/collections/chat_rooms/records?filter=${encodeURIComponent(`pilgrimage="${pg.id}"`)}&perPage=50`,
      su,
    )
    const room = rooms.body.items.find((r) => !r.group) || rooms.body.items[0]
    assert.ok(room, 'pokój pielgrzymki istnieje')

    const adminA = await loginAs(base, `att-admin-${uid()}@example.com`)
    const promote = await api('PATCH', `/api/collections/users/records/${adminA.user.id}`, su, {
      role: 'admin',
      assigned_pilgrimage: pg.id,
    })
    assert.equal(promote.status, 200, JSON.stringify(promote.body))

    const opiekun = await loginAs(base, `att-opiekun-${uid()}@example.com`)
    const setGuardian = await api('PATCH', `/api/collections/users/records/${opiekun.user.id}`, su, {
      role: 'opiekun',
      assigned_pilgrimage: pg.id,
      guardian_group: group.body.id,
    })
    assert.equal(setGuardian.status, 200, JSON.stringify(setGuardian.body))

    const part = await api('POST', '/api/collections/participants/records', su, {
      user: opiekun.user.id,
      pilgrimage: pg.id,
      group: group.body.id,
      first_name: 'Marek',
      last_name: 'Obecnosciowy',
      email: opiekun.user.email,
      phone: '600100299',
      consent_processing: true,
      consent_version: '2026-12-14-v2',
      status: 'confirmed',
    })
    assert.equal(part.status, 200, JSON.stringify(part.body))

    const check = await api('POST', '/api/collections/chat_attendance_checks/records', su, {
      pilgrimage: pg.id,
      room: room.id,
      created_by: opiekun.user.id,
      title: 'Zbiórka wieczorna',
      deadline: '2026-12-30 18:00:00.000Z',
      status: 'open',
    })
    assert.equal(check.status, 200, JSON.stringify(check.body))
    const token = await api('POST', '/api/collections/chat_attendance_tokens/records', su, {
      check: check.body.id,
      room: room.id,
      created_by: opiekun.user.id,
      token: 'tok-' + uid(),
    })
    assert.equal(token.status, 200, JSON.stringify(token.body))
    const entry = await api('POST', '/api/collections/chat_attendance_entries/records', su, {
      check: check.body.id,
      user: opiekun.user.id,
      status: 'present',
      method: 'manual',
      room: room.id,
    })
    assert.equal(entry.status, 200, JSON.stringify(entry.body))

    const deleted = await api('POST', '/api/ordynariat/delete-participant', adminA.token, {
      participantId: part.body.id,
      confirmationName: 'Obecnosciowy',
    })
    assert.equal(deleted.status, 200, JSON.stringify(deleted.body))
    assert.equal(deleted.body.deleted, true)

    for (const [label, path, id] of [
      ['rekord uczestnika usunięty', '/api/collections/participants/records', part.body.id],
      ['konto opiekuna usunięte', '/api/collections/users/records', opiekun.user.id],
      ['sprawdzenie obecności usunięte', '/api/collections/chat_attendance_checks/records', check.body.id],
      ['token QR usunięty', '/api/collections/chat_attendance_tokens/records', token.body.id],
      ['wpis obecności usunięty', '/api/collections/chat_attendance_entries/records', entry.body.id],
    ]) {
      assert.equal((await api('GET', `${path}/${id}`, su)).status, 404, label)
    }
  } finally {
    if (server) await server.cleanup()
    await sink.stop()
  }
})
