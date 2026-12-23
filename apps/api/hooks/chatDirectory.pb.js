// ADR-0049: bezpieczny katalog RODO DM, tworzenie rozmów 1-na-1 i udostępnianie historii czatu.
console.log('HOOKLOAD chatDirectory.pb.js')

routerAdd('GET', '/api/ordynariat/chat/directory', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.denialMessageFor($app, e.auth, 'chat'))
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var dirLib = require(__hooks + '/lib/chatDirectory.js')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var auth = e.auth || (info && info.auth) || null
  var authId = auth ? String(auth.id || '') : ''
  if (!authId) return e.noContent(401)

  var pgId = ''
  try {
    pgId = helpers.sanitizeText((info && info.query && info.query.pilgrimage) || '')
  } catch (_e) {
    pgId = ''
  }
  if (!pgId) return e.json(400, { code: 'missing_pilgrimage' })

  // ADR-0117: katalog sprawdza flagę ŻĄDANEJ pielgrzymki, nie tylko własną.
  // Pielgrzym zapisany do dwóch pielgrzymek nie wejdzie przez katalog do wyłączonej;
  // admin i superadmin czytają dalej (obsługa zgłoszeń, historia).
  var role = String(auth.get('role') || 'user')
  var isSU = auth.get('is_superadmin') === true
  if (!isSU && (role === 'user' || role === 'opiekun') && groupFeatures.isPilgrimageChatDisabled($app, pgId))
    throw new ForbiddenError(groupFeatures.CHAT_OFF_MESSAGE)

  if (!dirLib.isPilgrimageMember($app, pgId, authId, auth)) {
    return e.noContent(403)
  }

  var directory = dirLib.buildDirectory($app, pgId)
  return e.json(200, directory)
})

routerAdd('POST', '/api/ordynariat/chat/direct', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.denialMessageFor($app, e.auth, 'chat'))
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var dirLib = require(__hooks + '/lib/chatDirectory.js')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var auth = e.auth || (info && info.auth) || null
  var authId = auth ? String(auth.id || '') : ''
  if (!authId) return e.noContent(401)

  var body = (info && info.body) || {}
  var pgId = helpers.sanitizeText(body.pilgrimageId || body.pilgrimage || '')
  var recipientId = helpers.sanitizeText(body.recipientUserId || body.recipient || '')
  if (!pgId || !recipientId) return e.json(400, { code: 'missing_params' })
  if (recipientId === authId) return e.json(400, { code: 'cannot_dm_self' })
  if (groupFeatures.isPilgrimageChatDisabled($app, pgId))
    throw new ForbiddenError(groupFeatures.CHAT_OFF_MESSAGE)

  if (!dirLib.isPilgrimageMember($app, pgId, authId, auth)) {
    return e.json(403, { code: 'not_a_member' })
  }
  if (!dirLib.isPilgrimageMember($app, pgId, recipientId, null)) {
    return e.json(403, { code: 'recipient_not_member' })
  }

  var pairKey = helpers.buildDmPairKey(pgId, authId, recipientId)
  if (!pairKey) return e.json(400, { code: 'invalid_pair' })

  try {
    var existing = $app.findRecordsByFilter(
      'chat_rooms',
      'dm_pair_key = {:key} && room_type = "direct"',
      '',
      1,
      0,
      { key: pairKey },
    )
    if (existing && existing.length > 0) {
      var found = existing[0]
      var labelsRaw = found.get('dm_labels')
      if (!labelsRaw && typeof found.getString === 'function') {
        try {
          labelsRaw = JSON.parse(found.getString('dm_labels') || '{}')
        } catch (_e) {
          labelsRaw = {}
        }
      }
      return e.json(200, {
        id: String(found.id),
        pilgrimage: String(found.get('pilgrimage') || pgId),
        group: '',
        room_type: 'direct',
        name: String(found.get('name') || ''),
        dm_participants: helpers.readStringArrayField(found, 'dm_participants'),
        dm_labels: labelsRaw || {},
        description: String(found.get('description') || ''),
        last_message_at: String(found.get('last_message_at') || ''),
        created: String(found.get('created') || ''),
        updated: String(found.get('updated') || ''),
      })
    }
  } catch (_e) {
    /* create below */
  }

  var pseudoRoom = {
    get: function (k) {
      return k === 'pilgrimage' ? pgId : ''
    },
  }
  var nameA = helpers.findAuthorName($app, pseudoRoom, authId)
  var nameB = helpers.findAuthorName($app, pseudoRoom, recipientId)
  var labels = {}
  labels[authId] = nameA
  labels[recipientId] = nameB

  try {
    var col = $app.findCollectionByNameOrId('chat_rooms')
    var participantsOrdered = authId < recipientId ? [authId, recipientId] : [recipientId, authId]
    var roomRec = new Record(col, {
      pilgrimage: pgId,
      group: '',
      room_type: 'direct',
      dm_participants: participantsOrdered,
      dm_pair_key: pairKey,
      dm_labels: labels,
      name: nameA + ' / ' + nameB,
    })
    $app.save(roomRec)
    return e.json(200, {
      id: String(roomRec.id),
      pilgrimage: pgId,
      group: '',
      room_type: 'direct',
      name: String(roomRec.get('name') || ''),
      dm_participants: participantsOrdered,
      dm_labels: labels,
      description: '',
      last_message_at: '',
      created: String(roomRec.get('created') || ''),
      updated: String(roomRec.get('updated') || ''),
    })
  } catch (err) {
    return e.json(500, { code: 'direct_create_failed' })
  }
})

routerAdd('POST', '/api/ordynariat/chat/rooms/{id}/share-history', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.denialMessageFor($app, e.auth, 'chat'))
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var auth = e.auth || (info && info.auth) || null
  var authId = auth ? String(auth.id || '') : ''
  if (!authId) return e.noContent(401)

  var roomId = ''
  try {
    roomId = String(e.request.pathValue('id') || '').trim()
  } catch (_e) {
    roomId = ''
  }
  if (!roomId) return e.json(400, { code: 'missing_room' })

  var room = null
  try {
    room = $app.findRecordById('chat_rooms', roomId)
  } catch (_e) {
    return e.json(404, { code: 'room_not_found' })
  }
  if (groupFeatures.isPilgrimageChatDisabled($app, String(room.get('pilgrimage') || '')))
    throw new ForbiddenError(groupFeatures.CHAT_OFF_MESSAGE)

  var role = String(auth.get('role') || 'user')
  var isSU = auth.get('is_superadmin') === true
  var isStaff = isSU || role === 'admin' || role === 'opiekun'
  if (!isStaff || !helpers.isRoomMember($app, room, authId, role)) {
    return e.noContent(403)
  }

  var body = (info && info.body) || {}
  var targetName = helpers.sanitizeText(body.recipientName || '')
  var limit = Math.min(Math.max(Number(body.limit) || 10, 1), 25)

  var recent = []
  try {
    recent = $app.findRecordsByFilter(
      'chat_messages',
      'room = {:room} && type != "system"',
      '-created',
      limit,
      0,
      { room: roomId },
    )
  } catch (_e) {
    recent = []
  }

  var dirLib = require(__hooks + '/lib/chatDirectory.js')
  var senderName = helpers.findAuthorName($app, room, authId)
  var systemMeta = dirLib.buildHistoryShareMeta({
    recentRecords: recent,
    targetName: targetName,
    senderName: senderName,
    formatPreview: helpers.formatShortPreview,
  })
  var msgText =
    senderName +
    ' udostępnił(a) historię ostatnich ' +
    systemMeta.count +
    ' wiadomości' +
    (targetName ? ' dla: ' + targetName : '') +
    '.'

  try {
    var msgCol = $app.findCollectionByNameOrId('chat_messages')
    var msgRec = new Record(msgCol, {
      room: roomId,
      author: authId,
      author_name: senderName,
      body: msgText,
      type: 'system',
      link_urls: [],
      mentions: [],
      pilgrimage: String(room.get('pilgrimage') || ''),
      group: String(room.get('group') || ''),
      room_type: helpers.getRoomType(room),
      dm_participants: helpers.readStringArrayField(room, 'dm_participants'),
      system_kind: 'history_shared',
      system_meta: systemMeta,
    })
    $app.save(msgRec)
    return e.json(200, {
      ok: true,
      messageId: String(msgRec.id),
      count: systemMeta.count,
    })
  } catch (err) {
    return e.json(500, { code: 'share_history_failed' })
  }
})
