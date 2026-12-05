// ADR-0063: usunięcie wiadomości czatu jako nagrobek.
// Rekord zostaje (#350): ustawiamy `deleted_at`/`deleted_by`, czyścimy jawne pola.
// Szyfrogram i załączniki zostają w bazie, ale API zwraca je wyłącznie superuserowi.
console.log('HOOKLOAD chatMessageDelete.pb.js')

routerAdd('POST', '/api/ordynariat/chat/messages/{id}/delete', (e) => {
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var auth = e.auth || (info && info.auth) || null
  var authId = auth ? String(auth.id || '') : ''
  if (!authId) return e.json(401, { code: 'unauthorized' })

  var msgId = ''
  try {
    msgId = String(e.request.pathValue('id') || '').trim()
  } catch (_e) {}
  var msg = null
  try {
    msg = msgId ? $app.findRecordById('chat_messages', msgId) : null
  } catch (_e) {}
  if (!msg) return e.json(404, { code: 'message_not_found' })

  var room = null
  try {
    room = $app.findRecordById('chat_rooms', String(msg.get('room') || ''))
  } catch (_e) {}
  if (!room) return e.json(404, { code: 'message_not_found' })

  var user = null
  try {
    user = $app.findRecordById('users', authId)
  } catch (_e) {}
  var role = user ? String(user.get('role') || '') : ''
  // Osoba spoza pokoju nie dowiaduje się, że wiadomość istnieje.
  if (!helpers.isRoomMember($app, room, authId, role)) return e.json(404, { code: 'message_not_found' })

  var isAuthor = String(msg.get('author') || '') === authId
  if (!isAuthor && !canModerate(helpers, room, user, authId)) {
    return e.json(403, { code: 'forbidden', message: 'Możesz usunąć tylko własną wiadomość.' })
  }

  if (String(msg.get('deleted_at') || '')) {
    return e.json(200, {
      id: msgId,
      deleted_at: String(msg.get('deleted_at')),
      deleted_by: String(msg.get('deleted_by') || ''),
    })
  }

  try {
    msg.set('deleted_at', new Date().toISOString())
    msg.set('deleted_by', authId)
    msg.set('body', '')
    msg.set('link_urls', [])
    msg.set('reply_preview', '')
    $app.save(msg)
  } catch (_e) {
    return e.json(500, { code: 'delete_failed' })
  }

  // Dawne odpowiedzi jawne trzymają kopię cytatu rodzica na serwerze — też znika.
  try {
    var replies = $app.findRecordsByFilter(
      'chat_messages',
      'reply_to = {:id} && reply_preview != ""',
      '',
      500,
      0,
      {
        id: msgId,
      },
    )
    for (var i = 0; i < replies.length; i++) {
      replies[i].set('reply_preview', '')
      $app.save(replies[i])
    }
  } catch (_e) {
    console.log('chat_reply_preview_clear_failed')
  }

  try {
    $app.save(
      new Record($app.findCollectionByNameOrId('access_logs'), {
        user: authId,
        pilgrimage: String(room.get('pilgrimage') || ''),
        action: 'delete_data',
        record_count: 1,
        details: 'chat_message ' + msgId + (isAuthor ? ' (autor)' : ' (moderacja)'),
      }),
    )
  } catch (_e) {
    console.log('access_log_write_failed')
  }

  return e.json(200, { id: msgId, deleted_at: String(msg.get('deleted_at')), deleted_by: authId })

  /** Admin/opiekun pielgrzymki pokoju albo superadmin — nigdy w DM (ADR-0063). */
  function canModerate(h, r, u, uid) {
    if (!u || h.getRoomType(r) === 'direct') return false
    if (u.get('is_superadmin') === true) return true
    var pg = String(r.get('pilgrimage') || '')
    var grp = String(r.get('group') || '')
    var userRole = String(u.get('role') || '')
    if (String(u.get('assigned_pilgrimage') || '') !== pg) return false
    if (userRole === 'admin') return true
    if (userRole !== 'opiekun') return false
    if (!grp) return true
    return String(u.get('guardian_group') || '') === grp || h.groupCreatedBy($app, grp) === uid
  }
})

// Nagrobek: szyfrogram, IV i załączniki widzi tylko superuser (także w realtime).
onRecordEnrich((e) => {
  if (String(e.record.get('deleted_at') || '')) {
    var su = false
    try {
      su = !!(e.requestInfo && e.requestInfo.auth && e.requestInfo.auth.isSuperuser())
    } catch (_e) {}
    if (!su) e.record.hide('ciphertext', 'iv', 'attachments')
  }
  e.next()
}, 'chat_messages')
