// ADR-0049: walidacja przypięć, ogłoszeń i przypomnień w pokojach czatu (chat_pins).
console.log('HOOKLOAD chatPins.pb.js')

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
    e.next()
    return
  }

  var authId = auth ? String(auth.id || '') : ''
  var role = auth ? String(auth.get('role') || 'user') : 'user'
  if (!authId) fail('Wymagane logowanie.')

  var rec = e.record
  var roomId = String(rec.get('room') || '').trim()
  if (!roomId) fail('Brak pokoju.')
  var room = null
  try {
    room = $app.findRecordById('chat_rooms', roomId)
  } catch (_e) {
    room = null
  }
  if (!room) fail('Nie znaleziono pokoju.')
  if (!helpers.isRoomMember($app, room, authId, role)) fail('Brak dostępu do tego pokoju.')

  var kind = String(rec.get('kind') || 'pin').trim()
  if (['pin', 'announcement', 'reminder'].indexOf(kind) === -1) {
    fail('Nieprawidłowy rodzaj wpisu.')
  }

  var pgId = String(room.get('pilgrimage') || '')
  var gId = String(room.get('group') || '')
  var roomType = helpers.getRoomType(room)
  var dmMembers = helpers.readStringArrayField(room, 'dm_participants')

  var msgId = String(rec.get('message') || '').trim()
  var body = helpers.sanitizeText(rec.get('body'))
  if (msgId) {
    var msg = null
    try {
      msg = $app.findRecordById('chat_messages', msgId)
    } catch (_e) {
      msg = null
    }
    if (!msg || String(msg.get('room') || '') !== roomId) {
      fail('Nieprawidłowa wiadomość do przypięcia.')
    }
    if (!body) {
      body = helpers.formatShortPreview(
        msg.get('body') || (String(msg.get('type') || '') === 'poll' ? 'Ankieta' : 'Załącznik'),
        300,
      )
    }
  }
  if (!body) fail('Treść przypięcia nie może być pusta.')
  if (body.length > 1200) body = body.slice(0, 1200)

  var title = helpers.sanitizeText(rec.get('title'))
  if (title.length > 160) title = title.slice(0, 160)

  var mapPointId = String(rec.get('map_point') || '').trim()
  if (mapPointId) {
    var mp = null
    try {
      mp = $app.findRecordById('map_points', mapPointId)
    } catch (_e) {
      mp = null
    }
    if (!mp || String(mp.get('pilgrimage') || '') !== pgId) {
      fail('Nieprawidłowy punkt mapy dla tej pielgrzymki.')
    }
  }

  rec.set('kind', kind)
  rec.set('title', title)
  rec.set('body', body)
  rec.set('author', authId)
  rec.set('author_name', helpers.findAuthorName($app, room, authId))
  rec.set('pilgrimage', pgId)
  rec.set('group', gId)
  rec.set('room_type', roomType)
  rec.set('dm_participants', dmMembers)

  e.next()
}, 'chat_pins')
