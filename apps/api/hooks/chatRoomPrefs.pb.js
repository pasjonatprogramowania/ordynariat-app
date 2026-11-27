// ADR-0049 / ADR-0055: preferencje pokoju użytkownika (wyciszenie, historia, folder, kolor).
console.log('HOOKLOAD chatRoomPrefs.pb.js')

function normalizePrefFields(record, helpers) {
  var allowedColors = ['', 'teal', 'green', 'amber', 'blue', 'purple', 'rose', 'slate']
  var folder = helpers.sanitizeText(record.get('folder') || '')
  if (folder.length > 60) folder = folder.slice(0, 60)
  record.set('folder', folder)

  var color = String(record.get('color') || '')
    .trim()
    .toLowerCase()
  if (allowedColors.indexOf(color) === -1) {
    throw new BadRequestError('Nieprawidłowy kolor pokoju.')
  }
  record.set('color', color)
}

onRecordCreateRequest((e) => {
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var fail = function (msg) {
    throw new BadRequestError(msg)
  }
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var auth = e.auth || (info && info.auth) || null
  var isSU = (function () {
    try {
      if (typeof e.hasSuperuserAuth === 'function') return !!e.hasSuperuserAuth()
    } catch (_e) {}
    return false
  })()
  if (isSU) {
    normalizePrefFields(e.record, helpers)
    e.next()
    return
  }

  var authId = auth ? String(auth.id || '') : ''
  var role = auth ? String(auth.get('role') || 'user') : 'user'
  if (!authId) fail('Wymagane logowanie.')

  var roomId = String(e.record.get('room') || '').trim()
  if (!roomId) fail('Brak pokoju.')
  var room = null
  try {
    room = $app.findRecordById('chat_rooms', roomId)
  } catch (_e) {
    room = null
  }
  if (!room || !helpers.isRoomMember($app, room, authId, role)) {
    fail('Brak dostępu do tego pokoju.')
  }

  normalizePrefFields(e.record, helpers)
  e.record.set('user', authId)
  e.next()
}, 'chat_room_prefs')

onRecordUpdateRequest((e) => {
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var isSU = (function () {
    try {
      if (typeof e.hasSuperuserAuth === 'function') return !!e.hasSuperuserAuth()
    } catch (_e) {}
    return false
  })()
  if (isSU) {
    normalizePrefFields(e.record, helpers)
    e.next()
    return
  }
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var auth = e.auth || (info && info.auth) || null
  var authId = auth ? String(auth.id || '') : ''
  if (!authId || String(e.record.get('user') || '') !== authId) {
    throw new BadRequestError('Brak dostępu.')
  }
  normalizePrefFields(e.record, helpers)
  e.next()
}, 'chat_room_prefs')
