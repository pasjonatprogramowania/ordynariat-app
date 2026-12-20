module.exports = {
  ensureRoom: function ($app, pilgrimageId, groupId, name) {
    try {
      if (!pilgrimageId) return
      var roomType = groupId ? 'group' : 'pilgrimage'
      var filter = groupId
        ? 'pilgrimage = {:pg} && group = {:grp} && room_type != "direct"'
        : 'pilgrimage = {:pg} && room_type = "pilgrimage"'
      var params = groupId ? { pg: pilgrimageId, grp: groupId } : { pg: pilgrimageId }
      var existing = $app.findRecordsByFilter('chat_rooms', filter, '', 1, 0, params)
      if ((!existing || existing.length === 0) && !groupId) {
        existing = $app.findRecordsByFilter(
          'chat_rooms',
          'pilgrimage = {:pg} && group = "" && room_type != "direct"',
          '',
          1,
          0,
          { pg: pilgrimageId },
        )
      }
      if (existing && existing.length > 0) {
        var room = existing[0]
        var changed = false
        var current = String(room.get('name') || '')
        if (name && current !== name) {
          room.set('name', name)
          changed = true
        }
        if (String(room.get('room_type') || '') !== roomType) {
          room.set('room_type', roomType)
          changed = true
        }
        // ADR-0104: stare pokoje grup dostają grupę także w `groups`.
        var groupsNow = room.get('groups')
        var groupsEmpty = !groupsNow || (Array.isArray(groupsNow) && groupsNow.length === 0)
        if (groupId && groupsEmpty) {
          room.set('groups', [groupId])
          changed = true
        }
        if (changed) $app.save(room)
        return
      }
      var col = $app.findCollectionByNameOrId('chat_rooms')
      var newRoom = new Record(col, {
        pilgrimage: pilgrimageId,
        group: groupId || '',
        groups: groupId ? [groupId] : [],
        room_type: roomType,
        name: name || 'Czat',
      })
      $app.save(newRoom)
    } catch (err) {
      try {
        $app
          .logger()
          .error('chat_room_ensure_failed', 'error', err && err.message ? err.message : String(err))
      } catch (_e) {
        // ignore
      }
    }
  },
}
