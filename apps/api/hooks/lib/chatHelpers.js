'use strict'

// ADR-0048 / ADR-0049: helpery czatu dla hooków JSVM PocketBase.
// Wymagane przez hooki wewnątrz callbacków: require(__hooks + '/lib/chatHelpers.js')

var URL_RE = /\bhttps?:\/\/[^\s<>"')\]]+/gi
var MAX_BODY = 4000
var MAX_ATTACHMENTS = 10

function sanitizeText(text) {
  try {
    var raw = String(text || '')
    // eslint-disable-next-line no-control-regex -- celowo usuwamy znaki sterujące
    var cleaned = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    return cleaned.trim()
  } catch (_e) {
    return ''
  }
}

function formatShortPreview(text, maxLen) {
  var limit = typeof maxLen === 'number' && maxLen > 10 ? maxLen : 160
  var cleaned = sanitizeText(text).replace(/\s+/g, ' ')
  if (cleaned.length <= limit) return cleaned
  return cleaned.slice(0, limit - 3) + '...'
}

function extractLinks(text) {
  try {
    var m = String(text || '').match(URL_RE)
    if (!m) return []
    var out = []
    for (var i = 0; i < m.length; i++) {
      var clean = String(m[i]).replace(/[),.;!?]+$/g, '')
      if (out.indexOf(clean) === -1) out.push(clean)
      if (out.length >= 20) break
    }
    return out
  } catch (_e) {
    return []
  }
}

function parseStringArray(raw) {
  if (!raw) return []
  var list = []
  // Pole JSON w PocketBase JSVM wraca jako tablica bajtów (types.JSONRaw) — dekodujemy do tekstu JSON.
  if (
    Array.isArray(raw) &&
    raw.length > 0 &&
    raw.every(function (b) {
      return typeof b === 'number'
    })
  ) {
    var text = ''
    for (var b = 0; b < raw.length; b++) text += String.fromCharCode(raw[b])
    raw = text
  }
  if (Array.isArray(raw)) {
    list = raw
  } else if (typeof raw === 'string') {
    var trimmed = raw.trim()
    if (!trimmed) return []
    if (trimmed.charAt(0) === '[') {
      try {
        var parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) list = parsed
      } catch (_e) {
        list = []
      }
    } else {
      list = trimmed.split(',')
    }
  }
  var out = []
  for (var i = 0; i < list.length; i++) {
    var item = String(list[i] === null || list[i] === undefined ? '' : list[i]).trim()
    if (!item) continue
    if (out.indexOf(item) === -1) out.push(item)
    if (out.length >= 50) break
  }
  return out
}

function readStringArrayField(rec, field) {
  if (!rec) return []
  try {
    var raw = rec.get(field)
    var parsed = parseStringArray(raw)
    if (parsed.length > 0) return parsed
  } catch (_e) {
    /* ignore */
  }
  try {
    if (typeof rec.getString === 'function') {
      return parseStringArray(rec.getString(field))
    }
  } catch (_e2) {
    /* ignore */
  }
  return []
}

/**
 * Grupy pokoju (ADR-0104): `groups` multi, a gdy puste - stare pojedyncze `group`.
 */
function roomGroupIds(room) {
  if (!room) return []
  var ids = readStringArrayField(room, 'groups')
  if (ids.length > 0) return ids
  var single = ''
  try {
    single = String(room.get('group') || '').trim()
  } catch (_e) {
    single = ''
  }
  return single ? [single] : []
}

function formatDisplayName(firstName, lastName, fallbackLabel) {
  var fb = sanitizeText(fallbackLabel || 'Uczestnik') || 'Uczestnik'
  var first = sanitizeText(firstName || '')
  var last = sanitizeText(lastName || '')
  if (first.indexOf('@') !== -1) first = ''
  if (last.indexOf('@') !== -1) last = ''
  if (!first) return fb
  var initial = last ? last.charAt(0).toUpperCase() + '.' : ''
  return (first + (initial ? ' ' + initial : '')).trim()
}

function buildDmPairKey(pilgrimageId, uidA, uidB) {
  var pg = String(pilgrimageId || '').trim()
  var a = String(uidA || '').trim()
  var b = String(uidB || '').trim()
  if (!pg || !a || !b || a === b) return ''
  var pair = a < b ? [a, b] : [b, a]
  return pg + ':' + pair[0] + ':' + pair[1]
}

function normalizeMentions(raw, body) {
  var list = Array.isArray(raw) ? parseStringArray(raw) : typeof raw === 'string' ? parseStringArray(raw) : []
  var text = String(body || '')
  if (/(^|[\s(])@(all|wszyscy)(?=[\s.,!?;:)]|$)/i.test(text) && list.indexOf('all') === -1) {
    list.push('all')
  }
  return list
}

function computeExpiresAt(preset, nowMs) {
  var base = typeof nowMs === 'number' && !isNaN(nowMs) ? nowMs : Date.now()
  var p = String(preset || '')
    .trim()
    .toLowerCase()
  if (!p || p === 'never' || p === 'bezterminowo') return ''
  var hours = 0
  if (p === '24h') hours = 24
  else if (p === '7d') hours = 24 * 7
  else if (p === '30d') hours = 24 * 30
  if (!hours) return ''
  return new Date(base + hours * 60 * 60 * 1000).toISOString()
}

function findAuthorName($app, room, authId) {
  try {
    if (!room || !authId) return 'Uczestnik'
    var pgId = String(room.get('pilgrimage') || '')
    try {
      var parts = $app.findRecordsByFilter(
        'participants',
        'user = {:user} && pilgrimage = {:pg} && status != "cancelled"',
        '-created',
        1,
        0,
        { user: authId, pg: pgId },
      )
      if (parts && parts.length > 0) {
        var p = parts[0]
        var name = formatDisplayName(p.get('first_name'), p.get('last_name'), '')
        if (name) return name
      }
    } catch (_e) {
      /* ignore */
    }
    try {
      var u = $app.findRecordById('users', authId)
      var uname = sanitizeText(u.get('name') || '')
      if (uname && uname.indexOf('@') === -1) return uname
      var role = String(u.get('role') || '')
      if (u.get('is_superadmin') === true || role === 'admin') return 'Organizator'
      if (role === 'opiekun') return 'Opiekun'
    } catch (_e) {
      /* ignore */
    }
  } catch (_e) {
    /* ignore */
  }
  return 'Uczestnik'
}

function getRoomType(room) {
  if (!room) return 'pilgrimage'
  var explicit = ''
  try {
    explicit = String(room.get('room_type') || '').trim()
  } catch (_e) {
    explicit = ''
  }
  if (explicit === 'pilgrimage' || explicit === 'group' || explicit === 'direct') return explicit
  try {
    if (String(room.get('group') || '').trim()) return 'group'
  } catch (_e2) {}
  return 'pilgrimage'
}

/**
 * Id konta, które założyło grupę z czatu (ADR-0053) - pusty string, gdy brak.
 * Używane przy sprawdzaniu sztabu pokoju grupowego.
 */
function groupCreatedBy($app, groupId) {
  if (!groupId) return ''
  try {
    var g = $app.findRecordById('groups', groupId)
    return String(g.get('created_by') || '')
  } catch (_e) {
    return ''
  }
}

function isRoomMember($app, room, authId, role) {
  try {
    if (!room || !authId) return false
    var roomType = getRoomType(room)
    if (roomType === 'direct') {
      var dmMembers = readStringArrayField(room, 'dm_participants')
      return dmMembers.indexOf(String(authId)) !== -1
    }

    var pgId = String(room.get('pilgrimage') || '')
    var gids = roomGroupIds(room)

    try {
      var u = $app.findRecordById('users', authId)
      if (u) {
        if (u.get('is_superadmin') === true) return true
        var userRole = String(u.get('role') || role || '')
        var assigned = String(u.get('assigned_pilgrimage') || '')
        if (userRole === 'admin' && assigned && assigned === pgId) return true
        if (userRole === 'opiekun' && assigned === pgId) {
          if (gids.length === 0) return true
          var guardianGroup = String(u.get('guardian_group') || '')
          for (var gi = 0; gi < gids.length; gi++) {
            if (guardianGroup && guardianGroup === gids[gi]) return true
            // ADR-0053: twórca podgrupy jest sztabem jej czatu.
            if (groupCreatedBy($app, gids[gi]) === String(authId)) return true
          }
        }
      }
    } catch (_e) {
      if (role === 'admin') {
        return false
      }
    }

    for (var gp = 0; gp < gids.length; gp++) {
      var partsG = $app.findRecordsByFilter(
        'participants',
        'user = {:user} && group = {:grp} && status != "cancelled"',
        '',
        1,
        0,
        { user: authId, grp: gids[gp] },
      )
      if (partsG && partsG.length > 0) return true
    }
    if (gids.length > 0) return false
    var partsP = $app.findRecordsByFilter(
      'participants',
      'user = {:user} && pilgrimage = {:pg} && status != "cancelled"',
      '',
      1,
      0,
      { user: authId, pg: pgId },
    )
    return !!(partsP && partsP.length > 0)
  } catch (_e) {
    return false
  }
}

/**
 * Sztab pokoju (ADR-0063): superadmin albo admin/opiekun przypisany do pielgrzymki pokoju
 * (opiekun podgrupy — tylko swojej, twórca podgrupy — jej). Nigdy w DM.
 */
function canModerateRoom($app, room, user) {
  if (!user || getRoomType(room) === 'direct') return false
  if (user.get('is_superadmin') === true) return true
  var pg = String(room.get('pilgrimage') || '')
  var gids = roomGroupIds(room)
  var role = String(user.get('role') || '')
  if (String(user.get('assigned_pilgrimage') || '') !== pg) return false
  if (role === 'admin') return true
  if (role !== 'opiekun') return false
  if (gids.length === 0) return true
  var guardianGroup = String(user.get('guardian_group') || '')
  for (var i = 0; i < gids.length; i++) {
    if (guardianGroup && guardianGroup === gids[i]) return true
    if (groupCreatedBy($app, gids[i]) === String(user.id)) return true
  }
  return false
}

/** Wzmianki: tylko `all` i członkowie pokoju, bez duplikatów, max 50 (ADR-0063). */
function filterMentions($app, room, list) {
  var out = []
  var seen = {}
  for (var i = 0; i < list.length && i < 200 && out.length < 50; i++) {
    var id = String(list[i] || '')
    if (!id || seen[id]) continue
    seen[id] = true
    if (id === 'all' || isRoomMember($app, room, id, '')) out.push(id)
  }
  return out
}

function normalizeRoomPrefFields(record) {
  var allowedColors = ['', 'teal', 'green', 'amber', 'blue', 'purple', 'rose', 'slate']
  var folder = sanitizeText(record.get('folder') || '')
  if (folder.length > 60) folder = folder.slice(0, 60)
  record.set('folder', folder)

  var color = String(record.get('color') || '')
    .trim()
    .toLowerCase()
  if (allowedColors.indexOf(color) === -1) {
    return 'Nieprawidłowy kolor pokoju.'
  }
  record.set('color', color)
  return null
}

module.exports = {
  URL_RE: URL_RE,
  MAX_BODY: MAX_BODY,
  MAX_ATTACHMENTS: MAX_ATTACHMENTS,
  sanitizeText: sanitizeText,
  formatShortPreview: formatShortPreview,
  extractLinks: extractLinks,
  parseStringArray: parseStringArray,
  readStringArrayField: readStringArrayField,
  roomGroupIds: roomGroupIds,
  formatDisplayName: formatDisplayName,
  buildDmPairKey: buildDmPairKey,
  normalizeMentions: normalizeMentions,
  computeExpiresAt: computeExpiresAt,
  findAuthorName: findAuthorName,
  getRoomType: getRoomType,
  isRoomMember: isRoomMember,
  canModerateRoom: canModerateRoom,
  filterMentions: filterMentions,
  groupCreatedBy: groupCreatedBy,
  normalizeRoomPrefFields: normalizeRoomPrefFields,
}
