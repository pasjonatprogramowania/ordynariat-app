// ADR-0048: głosy w ankietach czatu.
console.log('HOOKLOAD chatPollVotes.pb.js')

onRecordCreateRequest((e) => {
  // Pierwszy hook żądania rezerwuje klucz i opakowuje resztę łańcucha (także e.next()).
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {}
  require(__hooks + '/lib/idempotency.js').guard(e, info, () => e.next())
}, 'chat_poll_votes')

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

  var helpers = require(__hooks + '/lib/chatHelpers.js')
  var pollId = String(e.record.get('poll') || '')
  var optionId = String(e.record.get('option_id') || '').trim()
  if (!pollId) fail('Brak ankiety.')
  if (!optionId) fail('Wybierz opcję.')

  var poll, room
  try {
    poll = $app.findRecordById('chat_polls', pollId)
  } catch (_e) {
    fail('Nie znaleziono ankiety.')
  }
  try {
    room = $app.findRecordById('chat_rooms', String(poll.get('room') || ''))
  } catch (_e) {
    fail('Nie znaleziono pokoju.')
  }

  var role = auth ? String(auth.get('role') || 'user') : 'user'
  if (!helpers.isRoomMember($app, room, authId, role)) fail('Brak dostępu do pokoju.')

  var closes = String(poll.get('closes_at') || '')
  if (closes) {
    var t = Date.parse(closes)
    if (!isNaN(t) && Date.now() > t) fail('Ankieta jest zamknięta.')
  }

  var opts
  try {
    var raw = poll.getString('options')
    opts = raw ? JSON.parse(raw) : poll.get('options')
  } catch (_e) {
    try {
      opts = poll.get('options')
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
  if (!Array.isArray(opts)) opts = []
  var okOpt = false
  for (var i = 0; i < opts.length; i++) {
    var o = opts[i] || {}
    if (String(o.id || '') === optionId) {
      okOpt = true
      break
    }
  }
  if (!okOpt) fail('Nieprawidłowa opcja.')

  var multi = false
  try {
    multi = poll.get('multi') === true
  } catch (_e) {
    multi = false
  }
  if (!multi) {
    var existing = null
    try {
      existing = $app.findRecordsByFilter('chat_poll_votes', 'poll = {:poll} && user = {:user}', '', 1, 0, {
        poll: pollId,
        user: authId,
      })
    } catch (_e) {
      existing = null
    }
    if (existing && existing.length > 0) fail('Możesz oddać tylko jeden głos.')
  }

  e.next()
}, 'chat_poll_votes')
