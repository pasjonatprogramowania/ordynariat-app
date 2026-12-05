// ADR-0063 pkt 2: reguły grup wzmianek (wołane z hooks/chatMentionGroups.pb.js).
var RESERVED_TAGS = ['all', 'wszyscy', 'wszystkich']

/** Zwraca rekord pokoju, gdy zapis wolno wykonać; w przeciwnym razie rzuca błąd HTTP. */
function requireStaff($app, helpers, authId, roomId) {
  var room = null
  var user = null
  try {
    room = $app.findRecordById('chat_rooms', String(roomId || ''))
  } catch (_e) {}
  if (!room) throw new BadRequestError('Pokój nie istnieje.')
  try {
    user = $app.findRecordById('users', authId)
  } catch (_e) {}
  if (!helpers.canModerateRoom($app, room, user)) {
    throw new ForbiddenError('Grupami wzmianek zarządza sztab pokoju.')
  }
  return room
}

function validate($app, helpers, rec, room) {
  var tag = String(rec.get('tag') || '')
  if (!/^[a-z0-9-]{2,24}$/.test(tag) || RESERVED_TAGS.indexOf(tag) !== -1) {
    throw new BadRequestError('Nieprawidłowy tag grupy wzmianek.')
  }
  var members = helpers.parseStringArray(rec.get('members'))
  for (var i = 0; i < members.length; i++) {
    if (!helpers.isRoomMember($app, room, String(members[i]), '')) {
      throw new BadRequestError('Grupa może zawierać tylko członków pokoju.')
    }
  }
}

function isSuperuser(info) {
  try {
    return !!(info && info.auth && info.auth.isSuperuser())
  } catch (_e) {
    return false
  }
}

module.exports = { requireStaff: requireStaff, validate: validate, isSuperuser: isSuperuser }
