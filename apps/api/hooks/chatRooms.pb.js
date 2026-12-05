// ADR-0048: automatyczne pokoje czatu
console.log('HOOKLOAD chatRooms.pb.js')

onRecordAfterCreateSuccess(function (e) {
  // Najpierw reszta łańcucha PocketBase (m.in. rozgłoszenie realtime) — bez tego SSE milczy (#364).
  e.next()
  try {
    var lib = require(__hooks + '/lib/chatRooms.js')
    var pgId = String(e.record.id || '')
    var name = String(e.record.get('name') || 'Czat pielgrzymki')
    lib.ensureRoom($app, pgId, '', name)
  } catch (err) {
    try {
      $app.logger().error('chat_room_hook_failed', 'error', err && err.message ? err.message : String(err))
    } catch (_e) {}
  }
}, 'pilgrimages')

onRecordAfterUpdateSuccess(function (e) {
  // Najpierw reszta łańcucha PocketBase (m.in. rozgłoszenie realtime) — bez tego SSE milczy (#364).
  e.next()
  try {
    var lib = require(__hooks + '/lib/chatRooms.js')
    var pgId = String(e.record.id || '')
    var name = String(e.record.get('name') || 'Czat pielgrzymki')
    lib.ensureRoom($app, pgId, '', name)
  } catch (err) {
    try {
      $app.logger().error('chat_room_hook_failed', 'error', err && err.message ? err.message : String(err))
    } catch (_e) {}
  }
}, 'pilgrimages')

onRecordAfterCreateSuccess(function (e) {
  // Najpierw reszta łańcucha PocketBase (m.in. rozgłoszenie realtime) — bez tego SSE milczy (#364).
  e.next()
  try {
    var lib = require(__hooks + '/lib/chatRooms.js')
    var groupId = String(e.record.id || '')
    var pgId = String(e.record.get('pilgrimage') || '')
    var name = String(e.record.get('name') || 'Czat grupy')
    lib.ensureRoom($app, pgId, groupId, name)
  } catch (err) {
    try {
      $app.logger().error('chat_room_hook_failed', 'error', err && err.message ? err.message : String(err))
    } catch (_e) {}
  }
}, 'groups')

onRecordAfterUpdateSuccess(function (e) {
  // Najpierw reszta łańcucha PocketBase (m.in. rozgłoszenie realtime) — bez tego SSE milczy (#364).
  e.next()
  try {
    var lib = require(__hooks + '/lib/chatRooms.js')
    var groupId = String(e.record.id || '')
    var pgId = String(e.record.get('pilgrimage') || '')
    var name = String(e.record.get('name') || 'Czat grupy')
    lib.ensureRoom($app, pgId, groupId, name)
  } catch (err) {
    try {
      $app.logger().error('chat_room_hook_failed', 'error', err && err.message ? err.message : String(err))
    } catch (_e) {}
  }
}, 'groups')

onRecordDelete(function (e) {
  var groupId = String(e.record.id || '')
  var rooms = []
  try {
    rooms = $app.findRecordsByFilter('chat_rooms', 'room_type = "group" && group = {:gid}', '', 5, 0, {
      gid: groupId,
    })
  } catch (_e) {}
  e.next()
  for (var i = 0; i < rooms.length; i++) {
    try {
      $app.delete(rooms[i])
    } catch (err) {
      try {
        $app
          .logger()
          .error('chat_room_cleanup_failed', 'error', err && err.message ? err.message : String(err))
      } catch (_e2) {}
    }
  }
}, 'groups')
