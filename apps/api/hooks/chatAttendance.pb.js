// Z-24: sprawdzanie obecności w czacie (tworzenie, odczyt, potwierdzenie QR).
console.log('HOOKLOAD chatAttendance.pb.js')

function authOf(e) {
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  return e.auth || (info && info.auth) || null
}

function staffAllowed(auth, room) {
  var role = ''
  try {
    role = String(auth.get('role') || '')
  } catch (_e) {
    role = ''
  }
  if (!role) return true // konto superadmin (_superusers) nie ma pola role
  if (role === 'admin')
    return String(room.get('pilgrimage') || '') === String(auth.get('assigned_pilgrimage') || '')
  if (role === 'opiekun') return true
  return false
}

function namesMap(pgId) {
  var dirLib = require(__hooks + '/lib/chatDirectory.js')
  var map = {}
  try {
    var dir = dirLib.buildDirectory($app, pgId)
    var items = (dir && dir.items) || []
    for (var i = 0; i < items.length; i++)
      map[String(items[i].userId)] = String(items[i].displayName || 'Uczestnik')
  } catch (_e) {}
  return map
}

function entriesFor(checkId) {
  try {
    return $app.findRecordsByFilter('chat_attendance_entries', 'check = {:id}', 'created', 500, 0, {
      id: checkId,
    })
  } catch (_e) {
    return []
  }
}

function checkJson(check, names) {
  var entries = entriesFor(String(check.id))
  var out = []
  for (var i = 0; i < entries.length; i++) {
    var en = entries[i]
    var uid = String(en.get('user') || '')
    var item = {
      id: String(en.id),
      check: String(check.id),
      user: uid,
      userName: names[uid] || 'Uczestnik',
      status: String(en.get('status') || 'pending'),
    }
    var confirmedAt = String(en.get('confirmed_at') || '')
    if (confirmedAt) item.confirmedAt = confirmedAt
    var method = String(en.get('method') || '')
    if (method) item.method = method
    out.push(item)
  }
  var payload = {
    id: String(check.id),
    room: String(check.get('room') || ''),
    pilgrimage: String(check.get('pilgrimage') || ''),
    createdBy: String(check.get('created_by') || ''),
    title: String(check.get('title') || ''),
    deadline: String(check.get('deadline') || ''),
    status: String(check.get('status') || 'open'),
    entries: out,
  }
  var message = String(check.get('message') || '')
  if (message) payload.message = message
  return payload
}

routerAdd('POST', '/api/ordynariat/chat/attendance', (e) => {
  var helpers = require(__hooks + '/lib/chatHelpers.js')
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
  if (!staffAllowed(auth, room)) return e.json(403, { code: 'forbidden' })
  if (!helpers.isRoomMember($app, room, authId, String(auth.get('role') || 'user')))
    return e.json(403, { code: 'forbidden' })
  if (String(room.get('room_type') || '') === 'direct') return e.json(400, { code: 'direct_not_allowed' })

  var pgId = String(room.get('pilgrimage') || '')
  var names = namesMap(pgId)
  var check = null
  try {
    var checkCol = $app.findCollectionByNameOrId('chat_attendance_checks')
    check = new Record(checkCol, {
      pilgrimage: pgId,
      room: roomId,
      created_by: authId,
      title: title,
      deadline: deadline,
      status: 'open',
    })
    $app.save(check)
  } catch (_e) {
    return e.json(500, { code: 'check_create_failed' })
  }

  try {
    var entryCol = $app.findCollectionByNameOrId('chat_attendance_entries')
    for (var i = 0; i < userIds.length; i++) {
      var rec = new Record(entryCol, {
        check: check.id,
        user: userIds[i],
        status: 'pending',
      })
      $app.save(rec)
    }
  } catch (_e) {
    return e.json(500, { code: 'entries_create_failed' })
  }

  try {
    var msgCol = $app.findCollectionByNameOrId('chat_messages')
    var mentions = userIds.slice()
    var msg = new Record(msgCol, {
      room: roomId,
      author: authId,
      author_name: names[authId] || 'Organizator',
      body: 'Sprawdzenie obecności: ' + title,
      type: 'text',
      pilgrimage: pgId,
      group: String(room.get('group') || ''),
      room_type: String(room.get('room_type') || 'group'),
      dm_participants: helpers.readStringArrayField(room, 'dm_participants'),
      mentions: mentions,
      system_kind: 'attendance',
      system_meta: { checkId: String(check.id), title: title, deadline: deadline },
    })
    $app.save(msg)
    check.set('message', String(msg.id))
    $app.save(check)
  } catch (_e) {
    /* wiadomość nie jest krytyczna */
  }

  return e.json(200, checkJson(check, names))
})

routerAdd('GET', '/api/ordynariat/chat/attendance', (e) => {
  var helpers = require(__hooks + '/lib/chatHelpers.js')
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
  if (!helpers.isRoomMember($app, room, authId, String(auth.get('role') || 'user')))
    return e.json(403, { code: 'forbidden' })

  var pgId = String(room.get('pilgrimage') || '')
  var names = namesMap(pgId)
  var checks = []
  try {
    checks = $app.findRecordsByFilter('chat_attendance_checks', 'room = {:room}', '-created', 20, 0, {
      room: roomId,
    })
  } catch (_e) {
    checks = []
  }

  var now = Date.now()
  var out = []
  for (var i = 0; i < checks.length; i++) {
    var ch = checks[i]
    var expired = Date.parse(String(ch.get('deadline') || '')) < now
    if (expired && String(ch.get('status') || 'open') === 'open') {
      try {
        ch.set('status', 'closed')
        $app.save(ch)
        var entries = entriesFor(String(ch.id))
        for (var j = 0; j < entries.length; j++) {
          if (String(entries[j].get('status') || 'pending') === 'pending') {
            entries[j].set('status', 'absent')
            $app.save(entries[j])
          }
        }
      } catch (_e) {}
    }
    out.push(checkJson(ch, names))
  }
  return e.json(200, { items: out })
})

routerAdd('POST', '/api/ordynariat/chat/attendance/{id}/confirm', (e) => {
  var auth = e.auth || null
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

  var entry = null
  try {
    var found = $app.findRecordsByFilter(
      'chat_attendance_entries',
      'check = {:check} && user = {:user}',
      '',
      1,
      0,
      { check: checkId, user: authId },
    )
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

  var pgId = String(check.get('pilgrimage') || '')
  var names = namesMap(pgId)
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
