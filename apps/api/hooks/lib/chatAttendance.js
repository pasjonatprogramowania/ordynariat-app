// Z-24: helpery sprawdzania obecności (funkcje muszą być w lib, nie w pliku hooka).
var helpers = require(__hooks + '/lib/chatHelpers.js')

function isSuperuser(auth) {
  if (!auth) return false
  try {
    return String(auth.getString('role') || '') === ''
  } catch (_e) {
    return false
  }
}

function staffAllowed(auth, room) {
  if (!auth) return false
  try {
    if (auth.getBool('is_superadmin')) return true
  } catch (_e) {}
  var role = ''
  try {
    role = String(auth.getString('role') || '')
  } catch (_e) {
    role = ''
  }
  if (!role) return true
  var pg = ''
  try {
    pg = String(room.getString('pilgrimage') || '')
  } catch (_e) {
    pg = ''
  }
  if (role === 'admin') return pg !== '' && pg === String(auth.getString('assigned_pilgrimage') || '')
  // Opiekun: tylko wlasna pielgrzymka i (dla pokoju grupowego) wlasna grupa
  // albo grupa, ktora sam zalozyl z czatu (ADR-0053, `groups.created_by`).
  if (role === 'opiekun') {
    if (pg !== String(auth.getString('assigned_pilgrimage') || '')) return false
    var gids = helpers.roomGroupIds(room)
    if (gids.length === 0) return true
    var guardianGroup = String(auth.getString('guardian_group') || '')
    for (var i = 0; i < gids.length; i++) {
      if (guardianGroup && guardianGroup === gids[i]) return true
      if (helpers.groupCreatedBy($app, gids[i]) === String(auth.id || '')) return true
    }
    return false
  }
  return false
}

/**
 * Uczestnicy pielgrzymki (lub pokoju grupowego) - id użytkowników.
 * Używane przy tworzeniu sprawdzenia obecności, żeby zaprosić można było
 * wyłącznie osoby z tej samej pielgrzymki/pokoju.
 */
function membersOf($app, pgId, groupIds) {
  var out = []
  var gids = Array.isArray(groupIds) ? groupIds.filter(Boolean) : groupIds ? [String(groupIds)] : []
  try {
    if (gids.length > 0) {
      for (var g = 0; g < gids.length; g++) {
        var rowsG = $app.findRecordsByFilter(
          'participants',
          'pilgrimage = {:pg} && group = {:grp} && status != "cancelled"',
          '',
          5000,
          0,
          { pg: pgId, grp: gids[g] },
        )
        for (var j = 0; rowsG && j < rowsG.length; j++) {
          var uidG = String(rowsG[j].get('user') || '')
          if (uidG && out.indexOf(uidG) === -1) out.push(uidG)
        }
      }
    } else {
      var rows = $app.findRecordsByFilter(
        'participants',
        'pilgrimage = {:pg} && status != "cancelled"',
        '',
        5000,
        0,
        { pg: pgId },
      )
      for (var i = 0; rows && i < rows.length; i++) {
        var uid = String(rows[i].get('user') || '')
        if (uid && out.indexOf(uid) === -1) out.push(uid)
      }
    }
  } catch (_e) {}
  return out
}

function namesMap($app, pgId) {
  var map = {}
  try {
    var dirLib = require(__hooks + '/lib/chatDirectory.js')
    var dir = dirLib.buildDirectory($app, pgId)
    var items = (dir && dir.items) || []
    for (var i = 0; i < items.length; i++)
      map[String(items[i].userId)] = String(items[i].displayName || 'Uczestnik')
  } catch (_e) {}
  return map
}

function entriesFor($app, checkId) {
  try {
    var filter = 'check = "' + String(checkId).replace(/"/g, '') + '"'
    return $app.findRecordsByFilter('chat_attendance_entries', filter, '', 500, 0)
  } catch (_e) {
    return []
  }
}

/**
 * Token kodu QR trzymany w osobnej kolekcji `chat_attendance_tokens` -
 * czytaja go tylko sztab (tworca sprawdzenia, admin, opiekun grupy).
 * W `chat_attendance_checks` tokenu nie ma, bo pole czytaja wszyscy
 * uczestnicy pielgrzymki, a token jest dowodem skanowania.
 */
function tokenFor($app, checkId) {
  try {
    var records = $app.findRecordsByFilter(
      'chat_attendance_tokens',
      'check = "' + String(checkId).replace(/"/g, '') + '"',
      '',
      1,
      0,
    )
    if (records && records.length) return String(records[0].get('token') || '')
  } catch (_e) {}
  return ''
}

function checkJson($app, check, names, includeToken) {
  var entries = entriesFor($app, String(check.id))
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
  // Token kodu QR widzi tylko sztab - inaczej każdy członek pokoju mógłby
  // potwierdzić obecność bez skanowania wydrukowanego kodu. Token leży
  // w `chat_attendance_tokens`, nie w rekordzie sprawdzenia.
  if (includeToken) payload.qrToken = tokenFor($app, String(check.id))
  return payload
}

module.exports = {
  isSuperuser: isSuperuser,
  staffAllowed: staffAllowed,
  membersOf: membersOf,
  namesMap: namesMap,
  entriesFor: entriesFor,
  tokenFor: tokenFor,
  checkJson: checkJson,
  sanitizeText: helpers.sanitizeText,
  readStringArrayField: helpers.readStringArrayField,
  isRoomMember: helpers.isRoomMember,
}
