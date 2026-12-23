// ADR-0053: opiekun grupy zaklada nowa podgrupe z czatu.
// Reguly kolekcji `groups` zostaja ADMIN - zapis robi hook z uprawnieniami serwera.
// Pokoj czatu dla nowej grupy zaklada istniejacy hook `chatRooms.pb.js`.
console.log('HOOKLOAD chatGroups.pb.js')

routerAdd('POST', '/api/ordynariat/chat/groups', (e) => {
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
  if (!authId) return e.json(401, { code: 'unauthorized' })

  var body = (info && info.body) || {}
  var name = helpers.sanitizeText(body.name || '').trim()
  if (name.length < 2 || name.length > 120) return e.json(400, { code: 'invalid_name' })

  var role = String(auth.getString('role') || '')
  var assigned = String(auth.getString('assigned_pilgrimage') || '')
  var isSU = auth.getBool('is_superadmin')
  var pgId = helpers.sanitizeText(body.pilgrimage || body.pilgrimageId || '')

  if (isSU) {
    if (!pgId) return e.json(400, { code: 'missing_pilgrimage' })
  } else {
    if ((role !== 'admin' && role !== 'opiekun') || !assigned) return e.json(403, { code: 'forbidden' })
    if (pgId && pgId !== assigned) return e.json(403, { code: 'forbidden' })
    pgId = assigned
  }

  try {
    $app.findRecordById('pilgrimages', pgId)
  } catch (_e) {
    return e.json(404, { code: 'pilgrimage_not_found' })
  }
  if (groupFeatures.isPilgrimageChatDisabled($app, pgId))
    throw new ForbiddenError(groupFeatures.CHAT_OFF_MESSAGE)

  var existing = []
  try {
    existing = $app.findRecordsByFilter('groups', 'pilgrimage = {:pg} && name = {:name}', '', 1, 0, {
      pg: pgId,
      name: name,
    })
  } catch (_e) {
    existing = []
  }
  if (existing && existing.length > 0) {
    return e.json(409, { code: 'group_exists', id: String(existing[0].id) })
  }

  var last = []
  try {
    last = $app.findRecordsByFilter('groups', 'pilgrimage = {:pg}', '-sort_order', 1, 0, { pg: pgId })
  } catch (_e) {
    last = []
  }
  var sortOrder = last && last.length ? (Number(last[0].get('sort_order')) || 0) + 1 : 1
  var palette = ['#34474D', '#2E6B4F', '#8A5A2B', '#5B4B8A', '#A03A3A', '#2B6A8A']
  var color = palette[(sortOrder - 1) % palette.length]

  var created = null
  try {
    var col = $app.findCollectionByNameOrId('groups')
    created = new Record(col, {
      pilgrimage: pgId,
      name: name,
      color: color,
      sort_order: sortOrder,
      created_by: authId,
    })
    $app.save(created)
  } catch (err) {
    return e.json(500, { code: 'group_create_failed', message: String(err) })
  }

  return e.json(200, {
    id: String(created.id),
    pilgrimage: pgId,
    name: name,
    color: color,
    sort_order: sortOrder,
    created_by: authId,
  })
})
