// Z-24: sprawdzanie obecności w czacie (tworzenie, odczyt, potwierdzenie QR).
console.log('HOOKLOAD chatAttendance.pb.js')

routerAdd('POST', '/api/ordynariat/chat/attendance', (e) => {
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var att = require(__hooks + '/lib/chatAttendance.js')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var auth = e.auth || (info && info.auth) || null
  var authId = auth ? String(auth.id || '') : ''
  if (!authId) return e.json(401, { code: 'unauthorized' })

  var body = (info && info.body) || {}
  var roomId = helpers.sanitizeText(body.room || '')
  var title = helpers.sanitizeText(body.title || '')
  var deadline = String(body.deadline || '')
  var userIds = Array.isArray(body.userIds) ? body.userIds.map(String).filter(Boolean) : []
  if (!roomId || !title || !deadline || !userIds.length) return e.json(400, { code: 'missing_fields' })
  if (isNaN(Date.parse(deadline))) return e.json(400, { code: 'invalid_deadline' })

  var room = null
  try {
    room = $app.findRecordById('chat_rooms', roomId)
  } catch (_e) {
    return e.json(404, { code: 'room_not_found' })
  }
  try {
    if (!att.staffAllowed(auth, room)) return e.json(403, { code: 'forbidden' })
    if (
      !att.isSuperuser(auth) &&
      !helpers.isRoomMember($app, room, authId, String(auth.getString('role') || 'user'))
    )
      return e.json(403, { code: 'forbidden' })
  } catch (err) {
    return e.json(500, { code: 'attendance_guard_failed', message: String(err) })
  }
  if (String(room.getString('room_type') || '') === 'direct')
    return e.json(400, { code: 'direct_not_allowed' })

  var pgId = String(room.getString('pilgrimage') || '')
  var names = att.namesMap($app, pgId)
  var check = null
  try {
    var checkCol = $app.findCollectionByNameOrId('chat_attendance_checks')
    check = new Record(checkCol, {
      pilgrimage: pgId,
      room: roomId,
      created_by: authId,
      title: title,
      deadline: deadline.replace('T', ' '),
      status: 'open',
    })
    $app.save(check)
  } catch (_e) {
    return e.json(500, { code: 'check_create_failed' })
  }

  // Token QR trzymamy osobno (`chat_attendance_tokens`) - pole w rekordzie
  // sprawdzenia czytaja wszyscy uczestnicy pielgrzymki, a token jest dowodem.
  var qrToken = ''
  try {
    var tokenCol = $app.findCollectionByNameOrId('chat_attendance_tokens')
    var tokenRec = new Record(tokenCol, {
      check: String(check.id),
      room: roomId,
      created_by: authId,
      token: $security.randomString(24),
    })
    $app.save(tokenRec)
    qrToken = String(tokenRec.get('token') || '')
  } catch (_e) {
    return e.json(500, { code: 'token_create_failed' })
  }

  try {
    var entryCol = $app.findCollectionByNameOrId('chat_attendance_entries')
    for (var i = 0; i < userIds.length; i++) {
      var rec = new Record(entryCol, { check: check.id, user: userIds[i], status: 'pending' })
      $app.save(rec)
    }
  } catch (_e) {
    return e.json(500, { code: 'entries_create_failed' })
  }

  try {
    var msgCol = $app.findCollectionByNameOrId('chat_messages')
    var msg = new Record(msgCol, {
      room: roomId,
      author: authId,
      author_name: names[authId] || 'Organizator',
      body: 'Sprawdzenie obecności: ' + title,
      type: 'text',
      pilgrimage: pgId,
      group: String(room.getString('group') || ''),
      room_type: String(room.getString('room_type') || 'group'),
      dm_participants: helpers.readStringArrayField(room, 'dm_participants'),
      mentions: userIds.slice(),
      system_kind: 'attendance',
      system_meta: { checkId: String(check.id), title: title, deadline: deadline },
    })
    $app.save(msg)
    check.set('message', String(msg.id))
    $app.save(check)
  } catch (_e) {
    /* wiadomość nie jest krytyczna */
  }

  var json = att.checkJson($app, check, names, true)
  if (qrToken) json.qrToken = qrToken
  return e.json(200, json)
})

routerAdd('GET', '/api/ordynariat/chat/attendance', (e) => {
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var att = require(__hooks + '/lib/chatAttendance.js')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var auth = e.auth || (info && info.auth) || null
  var authId = auth ? String(auth.id || '') : ''
  if (!authId) return e.json(401, { code: 'unauthorized' })

  var roomId = helpers.sanitizeText((info && info.query && info.query.room) || '')
  if (!roomId) return e.json(400, { code: 'missing_room' })

  var room = null
  try {
    room = $app.findRecordById('chat_rooms', roomId)
  } catch (_e) {
    return e.json(404, { code: 'room_not_found' })
  }
  if (
    !att.isSuperuser(auth) &&
    !helpers.isRoomMember($app, room, authId, String(auth.getString('role') || 'user'))
  )
    return e.json(403, { code: 'forbidden' })

  var pgId = String(room.getString('pilgrimage') || '')
  var names = att.namesMap($app, pgId)
  var checks = []
  try {
    var roomFilter = 'room = "' + String(roomId).replace(/"/g, '') + '"'
    checks = $app.findRecordsByFilter('chat_attendance_checks', roomFilter, '', 20, 0)
  } catch (_e) {
    checks = []
  }

  var now = Date.now()
  var staffView = false
  try {
    staffView = att.staffAllowed(auth, room)
  } catch (_e) {
    staffView = false
  }
  var out = []
  for (var i = 0; i < checks.length; i++) {
    var ch = checks[i]
    var expired = Date.parse(String(ch.get('deadline') || '')) < now
    if (expired && String(ch.get('status') || 'open') === 'open') {
      try {
        ch.set('status', 'closed')
        $app.save(ch)
        var entries = att.entriesFor($app, String(ch.id))
        for (var j = 0; j < entries.length; j++) {
          if (String(entries[j].get('status') || 'pending') === 'pending') {
            entries[j].set('status', 'absent')
            $app.save(entries[j])
          }
        }
      } catch (_e) {}
    }
    out.push(att.checkJson($app, ch, names, staffView))
  }
  return e.json(200, { items: out })
})

routerAdd('POST', '/api/ordynariat/chat/attendance/{id}/confirm', (e) => {
  var att = require(__hooks + '/lib/chatAttendance.js')
  var qr = require(__hooks + '/lib/attendanceQr.js')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var auth = e.auth || (info && info.auth) || null
  var authId = auth ? String(auth.id || '') : ''
  if (!authId) return e.json(401, { code: 'unauthorized' })

  var checkId = ''
  try {
    checkId = String(e.request.pathValue('id') || '').trim()
  } catch (_e) {}
  if (!checkId) return e.json(400, { code: 'missing_check' })

  var check = null
  try {
    check = $app.findRecordById('chat_attendance_checks', checkId)
  } catch (_e) {
    return e.json(404, { code: 'check_not_found' })
  }
  if (String(check.get('status') || 'open') !== 'open') return e.json(409, { code: 'check_closed' })
  if (Date.parse(String(check.get('deadline') || '')) < Date.now())
    return e.json(409, { code: 'deadline_passed' })

  // Wartość zeskanowanego kodu QR musi zgadzać się z tokenem tego sprawdzenia.
  var body = (info && info.body) || {}
  if (!qr.tokenMatches(att.tokenFor($app, String(check.id)), body.code))
    return e.json(400, { code: 'invalid_qr' })

  var entry = null
  try {
    var filter =
      'check = "' +
      String(checkId).replace(/"/g, '') +
      '" && user = "' +
      String(authId).replace(/"/g, '') +
      '"'
    var found = $app.findRecordsByFilter('chat_attendance_entries', filter, '', 1, 0)
    entry = found && found.length ? found[0] : null
  } catch (_e) {}
  if (!entry) return e.json(404, { code: 'entry_not_found' })

  try {
    entry.set('status', 'present')
    entry.set('confirmed_at', new Date().toISOString())
    entry.set('method', 'qr')
    $app.save(entry)
  } catch (_e) {
    return e.json(500, { code: 'confirm_failed' })
  }

  var names = att.namesMap($app, String(check.get('pilgrimage') || ''))
  return e.json(200, {
    id: String(entry.id),
    check: checkId,
    user: authId,
    userName: names[authId] || 'Uczestnik',
    status: 'present',
    confirmedAt: String(entry.get('confirmed_at') || ''),
    method: 'qr',
  })
})
