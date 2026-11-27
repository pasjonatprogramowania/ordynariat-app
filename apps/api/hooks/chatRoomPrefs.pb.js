// ADR-0049 / ADR-0055: preferencje pokoju użytkownika (wyciszenie, historia, folder, kolor).
console.log('HOOKLOAD chatRoomPrefs.pb.js')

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
    var suErr = helpers.normalizeRoomPrefFields(e.record)
    if (suErr) throw new BadRequestError(suErr)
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

  var err = helpers.normalizeRoomPrefFields(e.record)
  if (err) fail(err)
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
    var suErr = helpers.normalizeRoomPrefFields(e.record)
    if (suErr) throw new BadRequestError(suErr)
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
  var err = helpers.normalizeRoomPrefFields(e.record)
  if (err) throw new BadRequestError(err)
  e.next()
}, 'chat_room_prefs')
