// ADR-0048: tworzenie ankiet czatu (z walidacją członkostwa pokoju).
console.log('HOOKLOAD chatPolls.pb.js')

onRecordCreateRequest((e) => {
  // Pierwszy hook żądania rezerwuje klucz i opakowuje resztę łańcucha (także e.next()).
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  require(__hooks + '/lib/idempotency.js').guard(e, info, () => e.next())
}, 'chat_polls')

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
  e.record.set('author', authId)

  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var roomId = String(e.record.get('room') || '')
  if (!roomId) fail('Brak pokoju.')
  var room
  try {
    room = $app.findRecordById('chat_rooms', roomId)
  } catch (_e) {
    fail('Nie znaleziono pokoju.')
  }
  var role = auth ? String(auth.get('role') || 'user') : 'user'
  if (!helpers.isRoomMember($app, room, authId, role)) fail('Brak dostępu do pokoju.')

  var question = String(e.record.get('question') || '').trim()
  if (!question) fail('Podaj pytanie ankiety.')
  if (question.length > 300) e.record.set('question', question.slice(0, 300))

  var opts
  try {
    var raw = e.record.getString('options')
    opts = raw ? JSON.parse(raw) : e.record.get('options')
  } catch (_e) {
    try {
      opts = e.record.get('options')
    } catch (_e2) {
      opts = null
    }
  }
  if (typeof opts === 'string') {
    try {
      opts = JSON.parse(opts)
    } catch (_e) {
      opts = []
    }
  }
  if (!Array.isArray(opts) || opts.length < 2) fail('Ankieta musi mieć co najmniej 2 opcje.')
  if (opts.length > 10) fail('Maksymalnie 10 opcji.')
  e.record.set('options', opts)
  e.next()
}, 'chat_polls')
