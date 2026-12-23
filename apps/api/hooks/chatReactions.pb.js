// ADR-0048: reakcje do wiadomości czatu (z walidacją członkostwa pokoju).
console.log('HOOKLOAD chatReactions.pb.js')

onRecordCreateRequest((e) => {
  // Pierwszy hook żądania rezerwuje klucz i opakowuje resztę łańcucha (także e.next()).
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  require(__hooks + '/lib/idempotency.js').guard(e, info, () => e.next())
}, 'chat_reactions')

onRecordCreateRequest((e) => {
  var fail = function (msg) {
    throw new BadRequestError(msg)
  }
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  var auth = e.auth || (info && info.auth) || null
  var isSU = (function () {
    try {
      if (typeof e.hasSuperuserAuth === 'function') return !!e.hasSuperuserAuth()
    } catch (_e) {}
    return false
  })()
  if (isSU) {
    e.next()
    return
  }

  var authId = auth ? String(auth.id || '') : ''
  if (!authId) fail('Wymagane logowanie.')
  e.record.set('user', authId)
  var emoji = String(e.record.get('emoji') || '').trim()
  if (!emoji) fail('Wybierz reakcję.')
  if (emoji.length > 32) fail('Nieprawidłowa reakcja.')

  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var msgId = String(e.record.get('message') || '')
  if (!msgId) fail('Brak wiadomości.')
  var msg, room
  try {
    msg = $app.findRecordById('chat_messages', msgId)
  } catch (_e) {
    fail('Nie znaleziono wiadomości.')
  }
  try {
    room = $app.findRecordById('chat_rooms', String(msg.get('room') || ''))
  } catch (_e) {
    fail('Nie znaleziono pokoju.')
  }
  var role = auth ? String(auth.get('role') || 'user') : 'user'
  if (!helpers.isRoomMember($app, room, authId, role)) fail('Brak dostępu do pokoju.')

  e.next()
}, 'chat_reactions')
