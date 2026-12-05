// ADR-0063 pkt 2: zapis grup wzmianek tylko dla sztabu pokoju (nie DM); logika w lib/chatMentionGroups.js
// (uchwyty PocketBase nie widzą funkcji z zakresu pliku).
console.log('HOOKLOAD chatMentionGroups.pb.js')

onRecordCreateRequest((e) => {
  var lib = require(__hooks + '/lib/chatMentionGroups.js')
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var info = e.requestInfo()
  if (lib.isSuperuser(info)) return e.next()
  var authId = e.auth ? String(e.auth.id || '') : ''
  if (!authId) throw new UnauthorizedError('Wymagane logowanie.')
  var room = lib.requireStaff($app, helpers, authId, e.record.get('room'))
  e.record.set('created_by', authId)
  lib.validate($app, helpers, e.record, room)
  e.next()
}, 'chat_mention_groups')

onRecordUpdateRequest((e) => {
  var lib = require(__hooks + '/lib/chatMentionGroups.js')
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var info = e.requestInfo()
  if (lib.isSuperuser(info)) return e.next()
  var authId = e.auth ? String(e.auth.id || '') : ''
  if (!authId) throw new UnauthorizedError('Wymagane logowanie.')
  if (String(e.record.original().get('room') || '') !== String(e.record.get('room') || '')) {
    throw new BadRequestError('Nie można przenieść grupy do innego pokoju.')
  }
  var room = lib.requireStaff($app, helpers, authId, e.record.get('room'))
  lib.validate($app, helpers, e.record, room)
  e.record.set('created_by', e.record.original().get('created_by'))
  e.next()
}, 'chat_mention_groups')

onRecordDeleteRequest((e) => {
  var lib = require(__hooks + '/lib/chatMentionGroups.js')
  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var info = e.requestInfo()
  if (lib.isSuperuser(info)) return e.next()
  var authId = e.auth ? String(e.auth.id || '') : ''
  if (!authId) throw new UnauthorizedError('Wymagane logowanie.')
  lib.requireStaff($app, helpers, authId, e.record.get('room'))
  e.next()
}, 'chat_mention_groups')
