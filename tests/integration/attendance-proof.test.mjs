// H-01 regresja: uczestnik nie moze potwierdzic obecnosci bez skanu kodu QR.
// Wczesniej PATCH wlasnego wpisu ustawial status "present" (omijal dowod),
// a POST prosto do kolekcji tworzyl sprawdzenie poza hookiem sztabu.
// Test nie uzywa OTP/SMTP - konta zaklada superuser z haslem, logowanie haslem.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { ensureTestServer } from './_server.mjs'
import { superToken, uid } from './_auth.mjs'

test('obecnosc: uczestnik nie ustawi statusu i nie utworzy sprawdzenia', async () => {
  const server = await ensureTestServer({
    port: 8098,
    env: { TZ: 'UTC', DEMO_LOGIN_ENABLED: 'false' },
  })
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

  const password = 'haslo-testowe-12345'
  const makeUser = async (prefixip) => {
    const email = `${prefixip}-${uid()}@example.com`
    const created = await api('POST', '/api/collections/users/records', su, {
      email,
      password,
      passwordConfirm: password,
      verified: true,
      role: 'user',
      consent_marketing: false,
    })
    assert.equal(created.status, 200, JSON.stringify(created.body))
    return created.body
  }
  // auth-with-password jest dla users celowo wylaczone (tylko OTP),
  // wiec token bierzemy z impersonacji superusera - bez SMTP i bez OTP.
  const authUser = async (id) => {
    const r = await api('POST', '/api/collections/users/impersonate/' + id, su)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    return { user: r.body.record, token: r.body.token }
  }

  // Pielgrzymka + grupa (superuser omija reguly zapisu).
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
  assert.equal(pilgrimage.status, 200, JSON.stringify(pilgrimage.body))

  const group = await api('POST', '/api/collections/groups/records', su, {
    pilgrimage: pilgrimage.body.id,
    name: 'Grupa A',
    color: '#112233',
    sort_order: 1,
  })
  assert.equal(group.status, 200, JSON.stringify(group.body))

  const guardianRec = await makeUser('opiekun')
  await api('PATCH', '/api/collections/users/records/' + guardianRec.id, su, {
    role: 'opiekun',
    assigned_pilgrimage: pilgrimage.body.id,
    guardian_group: group.body.id,
  })
  const guardian = await authUser(guardianRec.id)

  const pilgrimRec = await makeUser('pielgrzym')
  const pilgrim = await authUser(pilgrimRec.id)

  // Uczestnicy pielgrzymki - endpoint sprawdzania obecności przyjmuje
  // wyłącznie osoby z `participants` tej pielgrzymki/grupy (ADR-0052 pkt 1).
  const addParticipant = async (user) => {
    const r = await api('POST', '/api/collections/participants/records', su, {
      pilgrimage: pilgrimage.body.id,
      group: group.body.id,
      user: user.id,
      status: 'confirmed',
      first_name: 'Jan',
      last_name: 'Testowy',
      email: `ucz-${uid()}@example.com`,
      phone: '600100200',
      consent_processing: true,
      consent_version: '2026-10-11-v1',
      consent_marketing: false,
    })
    assert.equal(r.status, 200, JSON.stringify(r.body))
  }
  await addParticipant(pilgrimRec)
  await addParticipant(guardianRec)

  const room = await api(
    'GET',
    '/api/collections/chat_rooms/records?perPage=1&filter=' + encodeURIComponent(`group="${group.body.id}"`),
    su,
  )
  assert.equal(room.status, 200, JSON.stringify(room.body))
  const roomId = room.body.items[0].id

  const deadline = new Date(Date.now() + 3600000).toISOString()
  const created = await api('POST', '/api/ordynariat/chat/attendance', guardian.token, {
    room: roomId,
    title: 'Zbiorka',
    deadline,
    userIds: [pilgrim.user.id],
  })
  assert.equal(created.status, 200, JSON.stringify(created.body))
  assert.ok(created.body.qrToken)

  const mine = await api(
    'GET',
    '/api/collections/chat_attendance_entries/records?perPage=50&filter=' +
      encodeURIComponent(`check="${created.body.id}" && user="${pilgrim.user.id}"`),
    pilgrim.token,
  )
  assert.equal(mine.status, 200, JSON.stringify(mine.body))
  assert.equal(mine.body.totalItems, 1)
  const entry = mine.body.items[0]
  assert.equal(entry.status, 'pending')

  const patch = await api(
    'PATCH',
    '/api/collections/chat_attendance_entries/records/' + entry.id,
    pilgrim.token,
    { status: 'present' },
  )
  assert.notEqual(patch.status, 200, 'uczestnik nie moze ustawic statusu wpisu')

  const second = await api('POST', '/api/ordynariat/chat/attendance', guardian.token, {
    room: roomId,
    title: 'Zbiorka 2',
    deadline,
    userIds: [guardian.user.id],
  })
  assert.equal(second.status, 200, JSON.stringify(second.body))

  const inject = await api('POST', '/api/collections/chat_attendance_entries/records', pilgrim.token, {
    check: second.body.id,
    user: pilgrim.user.id,
    status: 'present',
  })
  assert.notEqual(inject.status, 200, 'uczestnik nie moze dopisac wpisu poza hookiem')

  const direct = await api('POST', '/api/collections/chat_attendance_checks/records', pilgrim.token, {
    pilgrimage: pilgrimage.body.id,
    room: roomId,
    created_by: pilgrim.user.id,
    title: 'Bez sztabu',
    deadline,
    status: 'open',
    qr_token: 'dowolny',
  })
  assert.notEqual(direct.status, 200, 'uczestnik nie moze utworzyc sprawdzenia')

  const ok = await api('POST', `/api/ordynariat/chat/attendance/${created.body.id}/confirm`, pilgrim.token, {
    code: created.body.qrToken,
  })
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
  assert.equal(ok.body.status, 'present')

  const staff = await api('GET', '/api/ordynariat/chat/attendance?room=' + roomId, guardian.token)
  const found = (staff.body.items || []).find((c) => c.id === created.body.id)
  assert.equal(found.qrToken, created.body.qrToken)
  assert.equal(found.entries.find((e) => e.user === pilgrim.user.id).status, 'present')

  const asPilgrim = await api('GET', '/api/ordynariat/chat/attendance?room=' + roomId, pilgrim.token)
  const visible = (asPilgrim.body.items || []).find((c) => c.id === created.body.id)
  // Uczestnik bez rekordu w participants nie widzi nawet listy; jesli widzi - bez tokenu.
  assert.ok(!visible || visible.qrToken === undefined, 'uczestnik nie widzi qrToken')
})
