'use strict'

// #967 / ADR-0104: pusta lista `groups` znaczy „dla wszystkich”. Baza po usunięciu
// grupy sama wyjmuje ją z relacji, więc treść tylko tej grupy zobaczyliby wszyscy.
// Błędy zapytań celowo lecą dalej: bez pewności nie wolno usuwać grupy.

// Pokój `group` (tylko czat grupy) sprząta chatRooms.pb.js - tu liczymy pozostałe.
var COLLECTIONS = ['news', 'plan_days', 'events', 'drive_links', 'recording_categories', 'chat_rooms']

/** Liczba rekordów, których wszystkie grupy są na liście usuwanych `groupIds`. */
function countContent(app, groupIds) {
  var counts = {}
  var total = 0
  for (var c = 0; c < COLLECTIONS.length; c++) {
    var name = COLLECTIONS[c]
    var found = {}
    for (var g = 0; g < groupIds.length; g++) {
      var filter = 'groups.id ?= {:gid}'
      if (name === 'chat_rooms') filter += ' && room_type != "group" && room_type != "direct"'
      var rows = app.findRecordsByFilter(name, filter, '', 0, 0, { gid: groupIds[g] })
      for (var r = 0; r < rows.length; r++) {
        var onlyRemoved = rows[r].getStringSlice('groups').every(function (id) {
          return groupIds.indexOf(String(id)) !== -1
        })
        if (onlyRemoved) found[rows[r].id] = true
      }
    }
    counts[name] = Object.keys(found).length
    total += counts[name]
  }
  return { counts: counts, total: total }
}

/** Wiadomości czatów grup, które znikną razem z grupą (ostrzeżenie w panelu). */
function countChatMessages(app, groupIds) {
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var seen = {}
  var total = 0
  for (var g = 0; g < groupIds.length; g++) {
    var rooms = app.findRecordsByFilter(
      'chat_rooms',
      'room_type = "group" && (group = {:gid} || groups.id ?= {:gid})',
      '',
      0,
      0,
      { gid: groupIds[g] },
    )
    for (var i = 0; i < rooms.length; i++) {
      var removed = helpers.roomGroupIds(rooms[i]).every(function (id) {
        return groupIds.indexOf(String(id)) !== -1
      })
      if (!removed || seen[rooms[i].id]) continue
      seen[rooms[i].id] = true
      total += app.findRecordsByFilter('chat_messages', 'room = {:room} && deleted_at = ""', '', 0, 0, {
        room: rooms[i].id,
      }).length
    }
  }
  return total
}

module.exports = { countContent: countContent, countChatMessages: countChatMessages }
