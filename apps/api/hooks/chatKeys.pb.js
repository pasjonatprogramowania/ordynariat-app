// ADR-0060: walidacja kluczy pokoju czatu E2E + status kluczy pokoju.
// Serwer nie zna kluczy symetrycznych; pilnuje tylko członkostwa, korzenia epoki i rotacji.
console.log('HOOKLOAD chatKeys.pb.js')

onRecordCreateRequest((e) => {
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var lib = require(__hooks + '/lib/chatE2ee.js')
  var fail = function (msg) {
    throw new BadRequestError(msg)
  }
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {
    /* ignore */
  }
  try {
    if (typeof e.hasSuperuserAuth === 'function' && e.hasSuperuserAuth()) {
      e.next()
      return
    }
  } catch (_e) {
    /* ignore */
  }
  var auth = e.auth || (info && info.auth) || null
  var authId = auth ? String(auth.id || '') : ''
  if (!authId) fail('Wymagane logowanie.')

  var rec = e.record
  var roomId = String(rec.get('room') || '')
  var targetId = String(rec.get('user') || '')
  var version = Number(rec.get('key_version') || 0)
  if (!roomId || !targetId) fail('Brak pokoju lub adresata klucza.')
  if (!(version >= 1) || Math.floor(version) !== version) fail('Nieprawidłowa wersja klucza.')

  var room = null
  try {
    room = $app.findRecordById('chat_rooms', roomId)
  } catch (_e) {
    room = null
  }
  if (!room) fail('Pokój nie istnieje.')

  var members = lib.listRoomMemberIds($app, room, helpers)
  if (members.indexOf(authId) === -1) fail('Brak dostępu do tego pokoju.')
  if (members.indexOf(targetId) === -1) fail('Adresat nie jest członkiem pokoju.')

  var rows = lib.roomKeyRows($app, roomId)
  var current = lib.currentVersion(rows)
  var isNewEpoch = version === current + 1
  if (isNewEpoch) {
    // Pierwszy klucz pokoju (current = 0) albo rotacja po odejściu członka.
    if (current > 0 && !lib.rotationNeeded(rows, members, current)) fail('Rotacja klucza nie jest potrzebna.')
    // Epokę zaczyna twórca własną kopią (korzeń); unikalny indeks w bazie wyklucza drugi korzeń.
    if (targetId !== authId) fail('Nową wersję klucza zaczyna się od własnej kopii.')
    if (rec.get('epoch_root') !== true) fail('Nowa wersja klucza wymaga korzenia epoki.')
  } else if (version <= current) {
    if (rec.get('epoch_root') === true) fail('Ta wersja klucza ma już korzeń.')
    if (!lib.holds(rows, authId, version)) fail('Nie masz klucza tej wersji, więc nie możesz go przekazać.')
  } else {
    fail('Nieprawidłowa wersja klucza.')
  }

  rec.set('created_by', authId)
  rec.set('epoch_root', isNewEpoch)
  e.next()
}, 'chat_room_keys')

// GET /api/ordynariat/chat/rooms/{id}/keys/status
// Członek pokoju dostaje: bieżącą wersję, czy potrzebna rotacja oraz listę członków
// z kluczem publicznym i wersjami, które już posiadają (żeby wiedzieć komu opakować klucz).
routerAdd('GET', '/api/ordynariat/chat/rooms/{id}/keys/status', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.denialMessageFor($app, e.auth, 'chat'))
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var lib = require(__hooks + '/lib/chatE2ee.js')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {
    /* ignore */
  }
  var auth = e.auth || (info && info.auth) || null
  var authId = auth ? String(auth.id || '') : ''
  if (!authId) return e.json(401, { code: 'unauthorized' })

  var roomId = ''
  try {
    roomId = String(e.request.pathValue('id') || '').trim()
  } catch (_e) {
    /* ignore */
  }
  var room = null
  try {
    room = $app.findRecordById('chat_rooms', roomId)
  } catch (_e) {
    return e.json(404, { code: 'room_not_found' })
  }

  var members = lib.listRoomMemberIds($app, room, helpers)
  if (members.indexOf(authId) === -1) return e.json(403, { code: 'forbidden' })

  var rows = lib.roomKeyRows($app, roomId)
  var current = lib.currentVersion(rows)
  var out = []
  for (var i = 0; i < members.length; i++) {
    var uid = members[i]
    var versions = []
    for (var r = 0; r < rows.length; r++) {
      if (rows[r].user === uid) versions.push(rows[r].version)
    }
    versions.sort(function (a, b) {
      return a - b
    })
    var publicKey = null
    try {
      var k = $app.findFirstRecordByFilter('chat_user_keys', 'user = {:u}', { u: uid })
      publicKey = String(k.get('public_key') || '') || null
    } catch (_e) {
      publicKey = null
    }
    out.push({ user: uid, publicKey: publicKey, versions: versions })
  }
  return e.json(200, {
    currentVersion: current,
    rotationNeeded: lib.rotationNeeded(rows, members, current),
    members: out,
  })
})
