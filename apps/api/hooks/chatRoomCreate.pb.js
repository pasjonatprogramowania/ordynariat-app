// ADR-0048: tworzenie czatu grupy przez sztabu (admin/opiekun).
//
// Pokoje grup zaklada hook `chatRooms.pb.js` przy tworzeniu grupy, ale z
// poziomu panelu nie ma jak otworzyc czatu konkretnej grupy, a opiekun
// nie ma gdzie tego zrobic. Ten endpoint zapewnia pokoj dla grupy (tworzy
// go, jesli nie istnieje) i zwraca go.
//
// ADR-0104: przyjmuje tez `groups` (tablica) - jeden pokoj dla wielu grup
// pielgrzymki. Taki pokoj moze utworzyc superadmin albo admin pielgrzymki.
//
// Uprawnienia: superadministrator, administrator wlasnej pielgrzymki,
// opiekun - wylacznie swojej grupy.
console.log('HOOKLOAD chatRoomCreate.pb.js')

routerAdd('POST', '/api/ordynariat/chat/rooms', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.denialMessageFor($app, e.auth, 'chat'))
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var roomsLib = require(__hooks + '/lib/chatRooms.js')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var auth = e.auth || (info && info.auth) || null
  var authId = auth ? String(auth.id || '') : ''
  if (!authId) return e.json(401, { code: 'unauthorized' })

  var body = (info && info.body) || {}
  var groupIds = []
  if (Array.isArray(body.groups)) {
    for (var i = 0; i < body.groups.length && groupIds.length < 50; i++) {
      var gid = helpers.sanitizeText(body.groups[i] || '')
      if (gid && groupIds.indexOf(gid) === -1) groupIds.push(gid)
    }
  }
  if (!groupIds.length) {
    var singleId = helpers.sanitizeText(body.group || body.groupId || '')
    if (singleId) groupIds.push(singleId)
  }
  if (!groupIds.length) return e.json(400, { code: 'missing_group' })

  var groupRecords = []
  for (var g = 0; g < groupIds.length; g++) {
    var groupRec = null
    try {
      groupRec = $app.findRecordById('groups', groupIds[g])
    } catch (_e2) {
      groupRec = null
    }
    if (!groupRec) return e.json(404, { code: 'group_not_found' })
    groupRecords.push(groupRec)
  }

  var pgId = String(groupRecords[0].get('pilgrimage') || '')
  for (var p = 1; p < groupRecords.length; p++) {
    if (String(groupRecords[p].get('pilgrimage') || '') !== pgId)
      return e.json(400, { code: 'groups_mixed_pilgrimage' })
  }
  if (groupFeatures.isPilgrimageChatDisabled($app, pgId))
    throw new ForbiddenError(groupFeatures.CHAT_OFF_MESSAGE)

  var role = String(auth.get('role') || 'user')
  var isSU = (function () {
    try {
      if (typeof e.hasSuperuserAuth === 'function' && e.hasSuperuserAuth()) return true
    } catch (_e) {}
    try {
      if (typeof auth.getBool === 'function' && auth.getBool('is_superadmin')) return true
    } catch (_e2) {}
    return auth.get('is_superadmin') === true || String(auth.get('is_superadmin') || '') === 'true'
  })()
  var assigned = String(auth.get('assigned_pilgrimage') || '')
  var guardianGroup = String(auth.get('guardian_group') || '')

  var allowed = false
  if (isSU) {
    allowed = true
  } else if (role === 'admin' && assigned && assigned === pgId) {
    allowed = true
  } else if (groupIds.length === 1 && role === 'opiekun' && assigned && assigned === pgId) {
    // ADR-0053: wlasna grupa (guardian_group) albo grupa zalozona z czatu.
    if (guardianGroup && guardianGroup === groupIds[0]) {
      allowed = true
    } else {
      try {
        if (String(groupRecords[0].get('created_by') || '') === authId) allowed = true
      } catch (_e) {}
    }
  }
  if (!allowed) return e.json(403, { code: 'forbidden' })

  var roomName = helpers.sanitizeText(body.name || '')
  var room = null
  if (groupIds.length === 1) {
    var groupName = String(groupRecords[0].get('name') || 'Czat grupy')
    roomsLib.ensureRoom($app, pgId, groupIds[0], roomName || groupName)
    try {
      var found = $app.findRecordsByFilter(
        'chat_rooms',
        'pilgrimage = {:pg} && group = {:grp} && room_type != "direct"',
        '',
        1,
        0,
        { pg: pgId, grp: groupIds[0] },
      )
      if (found && found.length) room = found[0]
    } catch (_e) {}
  } else {
    var targetSorted = groupIds.slice().sort().join(',')
    try {
      var candidates = $app.findRecordsByFilter(
        'chat_rooms',
        'pilgrimage = {:pg} && room_type = "group"',
        '',
        200,
        0,
        { pg: pgId },
      )
      for (var c = 0; candidates && c < candidates.length; c++) {
        var candIds = helpers.roomGroupIds(candidates[c]).slice().sort().join(',')
        if (candIds === targetSorted) {
          room = candidates[c]
          break
        }
      }
    } catch (_e2) {}
    if (!room) {
      var col = $app.findCollectionByNameOrId('chat_rooms')
      room = new Record(col, {
        pilgrimage: pgId,
        group: '',
        groups: groupIds,
        room_type: 'group',
        name: roomName || 'Czat grup',
      })
      $app.save(room)
    }
  }
  if (!room) return e.json(500, { code: 'room_create_failed' })

  return e.json(200, {
    id: String(room.id),
    pilgrimage: pgId,
    group: String(room.get('group') || ''),
    groups: groupIds,
    room_type: 'group',
    name: String(room.get('name') || roomName || 'Czat'),
    description: String(room.get('description') || ''),
    last_message_at: String(room.get('last_message_at') || ''),
    created: String(room.get('created') || ''),
    updated: String(room.get('updated') || ''),
  })
})
