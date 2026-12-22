// ADR-0053: sztab pokoju grupowego (admin pielgrzymki, opiekun wlasnej grupy
// albo opiekun-tworca grupy) dopisuje osoby z calej pielgrzymki do grupy.
// Reguly kolekcji `participants` zostaja ADMIN - zapis robi hook serwera.
console.log('HOOKLOAD chatRoomMembers.pb.js')

routerAdd('POST', '/api/ordynariat/chat/rooms/{id}/members', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.denialMessageFor($app, e.auth, 'chat'))
  var att = require(__hooks + '/lib/chatAttendance.js')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var auth = e.auth || (info && info.auth) || null
  var authId = auth ? String(auth.id || '') : ''
  if (!authId) return e.json(401, { code: 'unauthorized' })

  var roomId = ''
  try {
    roomId = String(e.request.pathValue('id') || '').trim()
  } catch (_e) {}
  if (!roomId) return e.json(400, { code: 'missing_room' })

  var room = null
  try {
    room = $app.findRecordById('chat_rooms', roomId)
  } catch (_e) {
    return e.json(404, { code: 'room_not_found' })
  }

  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var gids = helpers.roomGroupIds(room)
  if (gids.length === 0) return e.json(400, { code: 'not_group_room' })
  // Przy wielu grupach nie zgadujemy, do której dopisać - sztab działa per grupa.
  if (gids.length > 1) return e.json(400, { code: 'multi_group_room' })
  var groupId = gids[0]

  try {
    if (!att.staffAllowed(auth, room)) return e.json(403, { code: 'forbidden' })
  } catch (_e) {
    return e.json(403, { code: 'forbidden' })
  }

  var body = (info && info.body) || {}
  var userIds = Array.isArray(body.userIds)
    ? body.userIds.map(String).filter(function (v) {
        return Boolean(v)
      })
    : []
  if (!userIds.length) return e.json(400, { code: 'missing_users' })
  if (userIds.length > 200) return e.json(400, { code: 'too_many_users' })

  var pgId = String(room.getString('pilgrimage') || '')
  var updated = 0
  try {
    for (var i = 0; i < userIds.length; i++) {
      var rows = $app.findRecordsByFilter(
        'participants',
        'pilgrimage = {:pg} && user = {:u} && status != "cancelled"',
        '',
        100,
        0,
        { pg: pgId, u: userIds[i] },
      )
      for (var r = 0; rows && r < rows.length; r++) {
        if (String(rows[r].get('group') || '') === groupId) continue
        rows[r].set('group', groupId)
        $app.save(rows[r])
        updated += 1
      }
    }
  } catch (err) {
    return e.json(500, { code: 'members_update_failed', message: String(err) })
  }

  return e.json(200, { updated: updated })
})
