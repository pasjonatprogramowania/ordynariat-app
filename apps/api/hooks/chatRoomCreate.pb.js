// ADR-0048: tworzenie czatu grupy przez sztabu (admin/opiekun).
//
// Pokoje grup zaklada hook `chatRooms.pb.js` przy tworzeniu grupy, ale z
// poziomu panelu nie ma jak otworzyc czatu konkretnej grupy, a opiekun
// nie ma gdzie tego zrobic. Ten endpoint zapewnia pokoj dla grupy (tworzy
// go, jesli nie istnieje) i zwraca go.
//
// Uprawnienia: superadministrator, administrator wlasnej pielgrzymki,
// opiekun - wylacznie swojej grupy.
console.log('HOOKLOAD chatRoomCreate.pb.js')

routerAdd('POST', '/api/ordynariat/chat/rooms', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.DENIED_MESSAGE)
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
  var groupId = helpers.sanitizeText(body.group || body.groupId || '')
  if (!groupId) return e.json(400, { code: 'missing_group' })

  var group = null
  try {
    group = $app.findRecordById('groups', groupId)
  } catch (_e) {
    group = null
  }
  if (!group) return e.json(404, { code: 'group_not_found' })

  var pgId = String(group.get('pilgrimage') || '')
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
  } else if (role === 'opiekun' && assigned && assigned === pgId) {
    // ADR-0053: wlasna grupa (guardian_group) albo grupa zalozona z czatu.
    if (guardianGroup && guardianGroup === groupId) {
      allowed = true
    } else {
      try {
        if (String(group.get('created_by') || '') === authId) allowed = true
      } catch (_e) {}
    }
  }
  if (!allowed) return e.json(403, { code: 'forbidden' })

  var groupName = String(group.get('name') || 'Czat grupy')
  roomsLib.ensureRoom($app, pgId, groupId, groupName)

  var room = null
  try {
    var found = $app.findRecordsByFilter(
      'chat_rooms',
      'pilgrimage = {:pg} && group = {:grp} && room_type != "direct"',
      '',
      1,
      0,
      { pg: pgId, grp: groupId },
    )
    if (found && found.length) room = found[0]
  } catch (_e) {}
  if (!room) return e.json(500, { code: 'room_create_failed' })

  return e.json(200, {
    id: String(room.id),
    pilgrimage: pgId,
    group: groupId,
    room_type: 'group',
    name: String(room.get('name') || groupName),
    description: String(room.get('description') || ''),
    last_message_at: String(room.get('last_message_at') || ''),
    created: String(room.get('created') || ''),
    updated: String(room.get('updated') || ''),
  })
})
