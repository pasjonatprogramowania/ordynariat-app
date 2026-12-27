// Testy reguł dostępu do pokojów grupowych, wiadomości i kolekcji powiązanych (ADR-0104).
import test from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { loginAs, makePilgrimageApi, superToken, uid } from './_auth.mjs'

const C = '/api/collections/'

async function call(base, method, path, token, body) {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const txt = await r.text()
  return { status: r.status, body: txt ? JSON.parse(txt) : null }
}

test('czat grup: dostęp wymaga logowania, dopasowuje grupy pokoju i czyści pokój po usunięciu grup', async () => {
  let server = null
  try {
    server = await ensureTestServer({ port: 8198 })
    const base = server.base
    const su = await superToken(base)
    const api = (method, path, token, body) => call(base, method, path, token, body)

    const p = await makePilgrimageApi(base, su)
    const mkGroup = async (name) => {
      const r = await api('POST', `${C}groups/records`, su, { pilgrimage: p.id, name: `${name}-${uid()}` })
      assert.equal(r.status, 200, JSON.stringify(r.body))
      return r.body
    }
    const gA = await mkGroup('GrupaA')
    const gB = await mkGroup('GrupaB')
    const gD = await mkGroup('GrupaD')

    const uA = await loginAs(base, `u-a-${uid()}@example.com`)
    const uNoGroup = await loginAs(base, `u-nogrp-${uid()}@example.com`)
    const uB = await loginAs(base, `u-b-${uid()}@example.com`)
    const uD = await loginAs(base, `u-d-${uid()}@example.com`)
    const guardianB = await loginAs(base, `op-b-${uid()}@example.com`)
    assert.equal(
      (
        await api('PATCH', `${C}users/records/${guardianB.user.id}`, su, {
          role: 'opiekun',
          assigned_pilgrimage: p.id,
          guardian_group: gB.id,
        })
      ).status,
      200,
    )

    const mkParticipant = (extra) =>
      api('POST', `${C}participants/records`, su, {
        pilgrimage: p.id,
        first_name: 'Jan',
        last_name: 'Testowy',
        email: `p-${uid()}@example.com`,
        phone: '600100200',
        consent_processing: true,
        consent_image: true,
        status: 'confirmed',
        ...extra,
      })
    assert.equal((await mkParticipant({ user: uA.user.id, group: gA.id })).status, 200)
    assert.equal((await mkParticipant({ user: uNoGroup.user.id, group: '' })).status, 200)
    assert.equal((await mkParticipant({ user: uB.user.id, group: gB.id })).status, 200)
    assert.equal((await mkParticipant({ user: uD.user.id, group: gD.id })).status, 200)
    // Uczestnicy bez konta (user = "").
    assert.equal((await mkParticipant({ user: '' })).status, 200)
    assert.equal((await mkParticipant({ user: '', group: gB.id })).status, 200)

    const roomRes = await api('POST', `${C}chat_rooms/records`, su, {
      pilgrimage: p.id,
      room_type: 'group',
      name: `BD-${uid()}`,
      group: '',
      groups: [gB.id, gD.id],
    })
    assert.equal(roomRes.status, 200, JSON.stringify(roomRes.body))
    const room = roomRes.body

    const msgRes = await api('POST', `${C}chat_messages/records`, su, {
      room: room.id,
      pilgrimage: p.id,
      room_type: 'group',
      body: 'Wiadomość grupowa BD',
      type: 'text',
      author: uB.user.id,
      author_name: 'Jan B.',
    })
    assert.equal(msgRes.status, 200, JSON.stringify(msgRes.body))
    const msg = msgRes.body

    // Sprawdzenie odbiorców powiadomień push po wysłaniu wiadomości przez użytkownika B.
    const msgNotify = await api('POST', `${C}chat_messages/records`, uB.token, {
      room: room.id,
      type: 'poll',
      body: 'Pytanie BD',
    })
    assert.equal(msgNotify.status, 200, JSON.stringify(msgNotify.body))
    const outbox = await api(
      'GET',
      `${C}chat_push_outbox/records?perPage=100&filter=${encodeURIComponent(`room="${room.id}"`)}`,
      su,
    )
    assert.equal(outbox.status, 200)
    const recipients = outbox.body.items.map((row) => row.user)
    assert.ok(!recipients.includes(uA.user.id), 'uczestnik spoza grup pokoju nie dostaje powiadomienia')
    assert.ok(recipients.includes(uD.user.id), 'uczestnik drugiej grupy pokoju dostaje powiadomienie')
    assert.ok(recipients.includes(guardianB.user.id), 'opiekun grupy pokoju dostaje powiadomienie')

    const pollRes = await api('POST', `${C}chat_polls/records`, su, {
      room: room.id,
      question: 'Spotkanie BD?',
      options: [
        { id: '1', label: 'Tak' },
        { id: '2', label: 'Nie' },
      ],
      author: uB.user.id,
    })
    assert.equal(pollRes.status, 200, JSON.stringify(pollRes.body))
    const poll = pollRes.body

    const voteRes = await api('POST', `${C}chat_poll_votes/records`, su, {
      poll: poll.id,
      user: uB.user.id,
      option_id: '1',
    })
    assert.equal(voteRes.status, 200, JSON.stringify(voteRes.body))
    const vote = voteRes.body

    const reactRes = await api('POST', `${C}chat_reactions/records`, su, {
      message: msg.id,
      user: uB.user.id,
      emoji: '👍',
    })
    assert.equal(reactRes.status, 200, JSON.stringify(reactRes.body))
    const reaction = reactRes.body

    const pinRes = await api('POST', `${C}chat_pins/records`, su, {
      room: room.id,
      pilgrimage: p.id,
      group: '',
      room_type: 'group',
      kind: 'pin',
      body: 'Przypięcie BD',
      author: uB.user.id,
      author_name: 'Jan B.',
    })
    assert.equal(pinRes.status, 200, JSON.stringify(pinRes.body))
    const pin = pinRes.body

    const mentionRes = await api('POST', `${C}chat_mention_groups/records`, su, {
      room: room.id,
      name: `zespol-${uid()}`,
      tag: `zespol-${uid()}`,
      members: [uB.user.id, uD.user.id],
    })
    assert.equal(mentionRes.status, 200, JSON.stringify(mentionRes.body))
    const mentionGroup = mentionRes.body

    const attCheckRes = await api('POST', `${C}chat_attendance_checks/records`, su, {
      pilgrimage: p.id,
      room: room.id,
      created_by: guardianB.user.id,
      title: 'Zbiórka BD',
      deadline: new Date(Date.now() + 3600_000).toISOString().replace('T', ' '),
      status: 'open',
    })
    assert.equal(attCheckRes.status, 200, JSON.stringify(attCheckRes.body))
    const attCheck = attCheckRes.body

    const attEntryRes = await api('POST', `${C}chat_attendance_entries/records`, su, {
      check: attCheck.id,
      user: uD.user.id,
      status: 'pending',
      room: room.id,
    })
    assert.equal(attEntryRes.status, 200, JSON.stringify(attEntryRes.body))
    const attEntry = attEntryRes.body

    const attTokenRes = await api('POST', `${C}chat_attendance_tokens/records`, su, {
      check: attCheck.id,
      room: room.id,
      created_by: guardianB.user.id,
      token: `tok-${uid()}`,
    })
    assert.equal(attTokenRes.status, 200, JSON.stringify(attTokenRes.body))
    const attToken = attTokenRes.body

    const prefRes = await api('POST', `${C}chat_room_prefs/records`, su, {
      room: room.id,
      user: uB.user.id,
      muted: true,
    })
    assert.equal(prefRes.status, 200, JSON.stringify(prefRes.body))
    const pref = prefRes.body

    const checks = [
      ['chat_rooms', room.id, `id="${room.id}"`],
      ['chat_messages', msg.id, `room="${room.id}"`],
      ['chat_polls', poll.id, `room="${room.id}"`],
      ['chat_poll_votes', vote.id, `poll="${poll.id}"`],
      ['chat_reactions', reaction.id, `message="${msg.id}"`],
      ['chat_pins', pin.id, `room="${room.id}"`],
      ['chat_mention_groups', mentionGroup.id, `room="${room.id}"`],
      ['chat_attendance_checks', attCheck.id, `room="${room.id}"`],
      ['chat_attendance_entries', attEntry.id, `check="${attCheck.id}"`],
      ['chat_attendance_tokens', attToken.id, `check="${attCheck.id}"`],
      ['chat_room_prefs', pref.id, `room="${room.id}"`],
    ]

    // 1. Anonim nie widzi żadnej kolekcji pokoju (ani list, ani view).
    for (const [col, id, filter] of checks) {
      const list = await api('GET', `${C}${col}/records?filter=${encodeURIComponent(filter)}`)
      assert.equal(list.body.items.length, 0, `anonim widzi ${col} (list)`)
      const view = await api('GET', `${C}${col}/records/${id}`)
      assert.equal(view.status, 404, `anonim widzi ${col} (view)`)
    }

    // 2. Uczestnik grupy A oraz uczestnik bez grupy nie widzą zasobów pokoju grup [B, D].
    for (const [label, tok] of [
      ['grupa A', uA.token],
      ['uczestnik bez grupy', uNoGroup.token],
    ]) {
      for (const [col, id, filter] of checks) {
        const list = await api('GET', `${C}${col}/records?filter=${encodeURIComponent(filter)}`, tok)
        assert.equal(list.body.items.length, 0, `${label} widzi ${col} (list)`)
        const view = await api('GET', `${C}${col}/records/${id}`, tok)
        assert.equal(view.status, 404, `${label} widzi ${col} (view)`)
      }
    }

    // Kontrola dodatnia: uczestnik grupy D i opiekun grupy B nadal mają dostęp.
    assert.equal((await api('GET', `${C}chat_rooms/records/${room.id}`, uD.token)).status, 200)
    assert.equal((await api('GET', `${C}chat_messages/records/${msg.id}`, uD.token)).status, 200)
    assert.equal((await api('GET', `${C}chat_rooms/records/${room.id}`, guardianB.token)).status, 200)
    assert.equal((await api('GET', `${C}chat_messages/records/${msg.id}`, guardianB.token)).status, 200)
    assert.equal((await api('GET', `${C}chat_polls/records/${poll.id}`, uD.token)).status, 200)
    assert.equal((await api('GET', `${C}chat_pins/records/${pin.id}`, uD.token)).status, 200)
    assert.equal((await api('GET', `${C}chat_reactions/records/${reaction.id}`, uD.token)).status, 200)
    assert.equal((await api('GET', `${C}chat_poll_votes/records/${vote.id}`, uD.token)).status, 200)
    assert.equal(
      (await api('GET', `${C}chat_attendance_checks/records/${attCheck.id}`, uD.token)).status,
      200,
    )
    assert.equal(
      (await api('GET', `${C}chat_attendance_entries/records/${attEntry.id}`, uD.token)).status,
      200,
    )
    // Opiekun grupy B może edytować przypięcie w pokoju wielogrupowym z group="".
    assert.equal(
      (await api('PATCH', `${C}chat_pins/records/${pin.id}`, guardianB.token, { body: 'Przypięcie BD v2' }))
        .status,
      200,
    )

    // 3. Usunięcie grupy B zostawia pokój tylko dla D; usunięcie D usuwa pokój.
    assert.equal((await api('DELETE', `${C}groups/records/${gB.id}`, su)).status, 204)
    const afterB = await api('GET', `${C}chat_rooms/records/${room.id}`, su)
    assert.equal(afterB.status, 200)
    assert.deepEqual(afterB.body.groups, [gD.id])
    assert.equal((await api('GET', `${C}chat_rooms/records/${room.id}`, uA.token)).status, 404)
    assert.equal((await api('GET', `${C}chat_rooms/records/${room.id}`, uD.token)).status, 200)

    assert.equal((await api('DELETE', `${C}groups/records/${gD.id}`, su)).status, 204)
    assert.equal((await api('GET', `${C}chat_rooms/records/${room.id}`, su)).status, 404)
    assert.equal((await api('GET', `${C}chat_rooms/records/${room.id}`, uA.token)).status, 404)
    assert.equal((await api('GET', `${C}chat_messages/records/${msg.id}`, uA.token)).status, 404)
  } finally {
    await server?.cleanup()
  }
})
