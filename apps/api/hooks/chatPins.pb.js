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
  if (kind !== 'pin' && role !== 'admin' && role !== 'opiekun') {
    var isSuperPin = false
    try {
      isSuperPin = auth && auth.get('is_superadmin') === true
    } catch (superErr) {}
    if (!isSuperPin) fail('Tylko sztab może tworzyć ogłoszenia i przypomnienia.')
  }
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
      // ADR-0060: treść wiadomości tekstowej jest szyfrogramem, więc serwer nie ma z czego zrobić podglądu.
      var fallback = String(msg.get('ciphertext') || '')
        ? 'Wiadomość zaszyfrowana'
        : String(msg.get('type') || '') === 'poll'
          ? 'Ankieta'
          : 'Załącznik'
      body = helpers.formatShortPreview(msg.get('body') || fallback, 300)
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

onRecordUpdateRequest((e) => {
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
  var orig = typeof rec.original === 'function' ? rec.original() : rec
  var roomId = String(orig.get('room') || '').trim()
  var pgId = String(orig.get('pilgrimage') || '')
  var gId = String(orig.get('group') || '')
  var roomType = String(orig.get('room_type') || '')
  var dmMembers = helpers.readStringArrayField(orig, 'dm_participants')
  var authorId = String(orig.get('author') || '')
  var authorName = String(orig.get('author_name') || '')

  var kind = String(rec.get('kind') || 'pin').trim()
  if (['pin', 'announcement', 'reminder'].indexOf(kind) === -1) {
    fail('Nieprawidłowy rodzaj wpisu.')
  }
  var body = helpers.sanitizeText(rec.get('body'))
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

  var isAdmin = role === 'admin' && pgId && String(auth.get('assigned_pilgrimage') || '') === pgId
  var roomForGuard = null
  if (roomId) {
    try {
      roomForGuard = $app.findRecordById('chat_rooms', roomId)
    } catch (_e) {
      roomForGuard = null
    }
  }
  var roomGids = roomForGuard ? helpers.roomGroupIds(roomForGuard) : gId ? [gId] : []
  var guardianGroup = String(auth.get('guardian_group') || '')
  var isGuardian =
    roomType !== 'direct' &&
    (!roomForGuard || helpers.getRoomType(roomForGuard) !== 'direct') &&
    role === 'opiekun' &&
    pgId &&
    String(auth.get('assigned_pilgrimage') || '') === pgId &&
    roomGids.some(function (gid) {
      return (guardianGroup && guardianGroup === gid) || helpers.groupCreatedBy($app, gid) === authId
    })
  var isSuper = auth.get('is_superadmin') === true
  if (authorId !== authId && roomType === 'direct') fail('Brak uprawnień do edycji.')
  if (authorId !== authId && !isAdmin && !isGuardian && !isSuper) {
    fail('Brak uprawnień do edycji przypięcia.')
  }

  // Pola niemutowalne nie mogą zostać podmienione przy PATCH.
  rec.set('room', roomId)
  rec.set('pilgrimage', pgId)
  rec.set('group', gId)
  rec.set('room_type', roomType)
  rec.set('dm_participants', dmMembers)
  rec.set('author', authorId)
  rec.set('author_name', authorName)
  rec.set('kind', kind)
  rec.set('title', title)
  rec.set('body', body)

  e.next()
}, 'chat_pins')
