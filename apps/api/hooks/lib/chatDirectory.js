'use strict'

// ADR-0049: bezpieczny katalog adresatów DM (RODO — brak e-maili i prywatnych telefonów).
var helpers = require(typeof __hooks !== 'undefined' ? __hooks + '/lib/chatHelpers.js' : './chatHelpers.js')

function sanitizePhone(phone) {
  var raw = String(phone || '').trim()
  if (!raw || raw.indexOf('@') !== -1) return ''
  return raw
}

function isPilgrimageMember($app, pilgrimageId, userId, userRecord) {
  if (!pilgrimageId || !userId) return false
  var u = userRecord || null
  if (!u) {
    try {
      u = $app.findRecordById('users', userId)
    } catch (_e) {
      u = null
    }
  }
  if (u) {
    if (u.get('is_superadmin') === true) return true
    var role = String(u.get('role') || '')
    var assigned = String(u.get('assigned_pilgrimage') || '')
    if ((role === 'admin' || role === 'opiekun') && assigned && assigned === pilgrimageId) {
      return true
    }
  }
  try {
    var parts = $app.findRecordsByFilter(
      'participants',
      'user = {:user} && pilgrimage = {:pg} && status != "cancelled"',
      '',
      1,
      0,
      { user: userId, pg: pilgrimageId },
    )
    return !!(parts && parts.length > 0)
  } catch (_e2) {
    return false
  }
}

function buildDirectory($app, pilgrimageId) {
  var groupNames = {}
  var groupPhones = {}
  var pilgrimagePhone = ''

  try {
    var pg = $app.findRecordById('pilgrimages', pilgrimageId)
    if (pg) pilgrimagePhone = sanitizePhone(pg.get('contact_phone'))
  } catch (_e) {
    pilgrimagePhone = ''
  }

  try {
    var groups = $app.findRecordsByFilter('groups', 'pilgrimage = {:pg}', 'name', 200, 0, {
      pg: pilgrimageId,
    })
    for (var g = 0; g < (groups || []).length; g++) {
      var grp = groups[g]
      var gId = String(grp.id || '')
      if (!gId) continue
      groupNames[gId] = helpers.sanitizeText(grp.get('name')) || 'Grupa'
      var phone = sanitizePhone(grp.get('leader_phone'))
      if (phone) groupPhones[gId] = phone
    }
  } catch (_e2) {
    /* ignore */
  }

  var byUser = {}
  try {
    var parts = $app.findRecordsByFilter(
      'participants',
      'pilgrimage = {:pg} && status != "cancelled" && user != ""',
      'first_name',
      1000,
      0,
      { pg: pilgrimageId },
    )
    for (var i = 0; i < (parts || []).length; i++) {
      var p = parts[i]
      var uid = String(p.get('user') || '').trim()
      if (!uid) continue
      var pgGrp = String(p.get('group') || '').trim()
      var pRoleLabel = helpers.sanitizeText(p.get('role_label')) || 'Uczestnik'
      var disp = helpers.formatDisplayName(p.get('first_name'), p.get('last_name'), 'Uczestnik')
      byUser[uid] = {
        userId: uid,
        displayName: disp,
        roleLabel: pRoleLabel,
        groupId: pgGrp,
        groupName: pgGrp && groupNames[pgGrp] ? groupNames[pgGrp] : '',
        isStaff: false,
        contactPhone: '',
      }
    }
  } catch (_e3) {
    /* ignore */
  }

  try {
    var staff = $app.findRecordsByFilter(
      'users',
      '(role = "admin" && assigned_pilgrimage = {:pg}) || (role = "opiekun" && assigned_pilgrimage = {:pg}) || is_superadmin = true',
      'name',
      200,
      0,
      { pg: pilgrimageId },
    )
    for (var s = 0; s < (staff || []).length; s++) {
      var u = staff[s]
      var suid = String(u.id || '').trim()
      if (!suid) continue
      var uRole = String(u.get('role') || '')
      var isSU = u.get('is_superadmin') === true
      var fallback = uRole === 'opiekun' ? 'Opiekun' : 'Organizator'
      var rawName = helpers.sanitizeText(u.get('name'))
      var cleanName = rawName && rawName.indexOf('@') === -1 ? rawName : ''
      var prev = byUser[suid] || null
      var guardGrp =
        uRole === 'opiekun' ? String(u.get('guardian_group') || '').trim() : prev ? prev.groupId : ''
      var grpPhone = guardGrp && groupPhones[guardGrp] ? groupPhones[guardGrp] : ''
      var staffPhone = uRole === 'opiekun' ? grpPhone || pilgrimagePhone : pilgrimagePhone
      byUser[suid] = {
        userId: suid,
        displayName: cleanName || (prev ? prev.displayName : '') || fallback,
        roleLabel: isSU || uRole === 'admin' ? 'Organizator' : 'Opiekun grupy',
        groupId: guardGrp,
        groupName: guardGrp && groupNames[guardGrp] ? groupNames[guardGrp] : '',
        isStaff: true,
        contactPhone: staffPhone || '',
      }
    }
  } catch (_e4) {
    /* ignore */
  }

  var items = []
  var keys = Object.keys(byUser)
  for (var k = 0; k < keys.length; k++) {
    items.push(byUser[keys[k]])
  }
  items.sort(function (a, b) {
    if (a.isStaff !== b.isStaff) return a.isStaff ? -1 : 1
    return String(a.displayName).localeCompare(String(b.displayName), 'pl')
  })

  return {
    items: items,
    pilgrimagePhone: pilgrimagePhone,
    groupPhones: groupPhones,
  }
}

function buildHistoryShareMeta(opts) {
  var recent = (opts && opts.recentRecords) || []
  var targetName = (opts && opts.targetName) || ''
  var senderName = (opts && opts.senderName) || ''
  var formatPreview =
    (opts && opts.formatPreview) ||
    function (s) {
      return String(s || '').slice(0, 100)
    }
  var chronological = recent.slice().reverse()
  var snippets = []
  for (var i = 0; i < chronological.length; i++) {
    var m = chronological[i]
    var previewInput = m.get('body') || (String(m.get('type') || '') === 'poll' ? 'Ankieta' : 'Załącznik')
    snippets.push({
      id: String(m.id || ''),
      authorName: String(m.get('author_name') || 'Uczestnik'),
      preview: formatPreview(previewInput, 100),
      created: String(m.get('created') || ''),
    })
  }
  return {
    sharedBy: senderName,
    recipientName: targetName,
    count: snippets.length,
    snippets: snippets,
  }
}

module.exports = {
  isPilgrimageMember: isPilgrimageMember,
  buildDirectory: buildDirectory,
  buildHistoryShareMeta: buildHistoryShareMeta,
}
