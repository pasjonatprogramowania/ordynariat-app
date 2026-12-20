// ADR-0060: logika serwerowa kluczy czatu E2E. Serwer NIGDY nie widzi treści ani kluczy
// symetrycznych — tu tylko członkostwo, wersje i „kto ma jaką kopię".
// Brak const/let/arrow: JSVM PocketBase ładuje te pliki przez require().

/** Id członków pokoju, którzy mogą dostać klucz. Superadmin bez członkostwa NIE jest członkiem. */
function listRoomMemberIds($app, room, helpers) {
  var out = []
  var add = function (uid) {
    uid = String(uid || '')
    if (uid && out.indexOf(uid) === -1) out.push(uid)
  }
  var roomType = helpers.getRoomType(room)
  if (roomType === 'direct') {
    var dm = helpers.readStringArrayField(room, 'dm_participants')
    for (var d = 0; d < dm.length; d++) add(dm[d])
    return out
  }
  var pgId = String(room.get('pilgrimage') || '')
  // ADR-0104: pokój może należeć do wielu grup - członkostwo to unia grup.
  var gids = helpers.roomGroupIds(room)

  if (gids.length === 0) {
    var parts = $app.findRecordsByFilter(
      'participants',
      'pilgrimage = {:pg} && status != "cancelled" && user != ""',
      '',
      0,
      0,
      { pg: pgId },
    )
    for (var i = 0; i < (parts || []).length; i++) add(parts[i].get('user'))
  } else {
    for (var g = 0; g < gids.length; g++) {
      var partsG = $app.findRecordsByFilter(
        'participants',
        'group = {:grp} && status != "cancelled" && user != ""',
        '',
        0,
        0,
        { grp: gids[g] },
      )
      for (var p = 0; p < (partsG || []).length; p++) add(partsG[p].get('user'))
    }
  }

  var admins = $app.findRecordsByFilter('users', 'role = "admin" && assigned_pilgrimage = {:pg}', '', 0, 0, {
    pg: pgId,
  })
  for (var j = 0; j < (admins || []).length; j++) add(admins[j].id)

  var guardians = $app.findRecordsByFilter(
    'users',
    'role = "opiekun" && assigned_pilgrimage = {:pg}',
    '',
    0,
    0,
    { pg: pgId },
  )
  for (var k = 0; k < (guardians || []).length; k++) {
    var guardianGroup = String(guardians[k].get('guardian_group') || '')
    if (gids.length === 0 || gids.indexOf(guardianGroup) !== -1) add(guardians[k].id)
  }

  for (var c = 0; c < gids.length; c++) add(helpers.groupCreatedBy($app, gids[c]))
  return out
}

/** Wszystkie wiersze kluczy pokoju jako proste obiekty { user, version }. */
function roomKeyRows($app, roomId) {
  var rows = $app.findRecordsByFilter('chat_room_keys', 'room = {:r}', '', 0, 0, { r: roomId })
  var out = []
  for (var i = 0; i < (rows || []).length; i++) {
    out.push({ user: String(rows[i].get('user') || ''), version: Number(rows[i].get('key_version') || 0) })
  }
  return out
}

function currentVersion(rows) {
  var max = 0
  for (var i = 0; i < rows.length; i++) if (rows[i].version > max) max = rows[i].version
  return max
}

function holds(rows, userId, version) {
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].user === userId && rows[i].version === version) return true
  }
  return false
}

/** Rotacja potrzebna, gdy posiadacz klucza bieżącej wersji nie jest już członkiem pokoju. */
function rotationNeeded(rows, memberIds, version) {
  if (version < 1) return false
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].version === version && memberIds.indexOf(rows[i].user) === -1) return true
  }
  return false
}

module.exports = {
  listRoomMemberIds: listRoomMemberIds,
  roomKeyRows: roomKeyRows,
  currentVersion: currentVersion,
  holds: holds,
  rotationNeeded: rotationNeeded,
}
