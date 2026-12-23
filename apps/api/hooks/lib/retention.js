// Retencja (ADR-0085, rodo.md § 3) jako moduł CommonJS (JSVM require).
// Moduł współdzieli $app między cronem a ręcznym uruchomieniem -
// deklaracje z góry pliku hooka nie są widoczne w callbackach.
//
// Model lekki: dane pielgrzymki znikają `end_date + 14 dni` (+ opcjonalne
// przesunięcie `retention_months`, 0-12 mies.), bez karencji i bez raportu.
// Logi dostępu i kolejka e-maili rotują po 14 dniach.

function runRetention(options) {
  const RETENTION_DAYS = 14
  const MAX_POSTPONE_MONTHS = 12
  const DAY_MS = 24 * 60 * 60 * 1000
  const opts = options || {}
  const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now()
  const execute = opts.execute === true
  const actorId = opts.actorId ? String(opts.actorId) : 'cron'
  const executeEnabled = String($os.getenv('RETENTION_EXECUTE') || 'false').toLowerCase() === 'true'
  const warnings = []

  const addMonths = (date, months) => {
    const result = new Date(date.getTime())
    const day = result.getUTCDate()
    result.setUTCDate(1)
    result.setUTCMonth(result.getUTCMonth() + months)
    const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate()
    result.setUTCDate(Math.min(day, lastDay))
    return result
  }
  const loadAll = (collection, filter, sort, params) => {
    const all = []
    let offset = 0
    const limit = 500
    const queryParams = params || {}
    for (let guard = 0; guard < 40; guard++) {
      let batch = []
      try {
        batch = $app.findRecordsByFilter(collection, filter || '', sort || '', limit, offset, queryParams)
      } catch (err) {
        batch = []
      }
      if (!batch || batch.length === 0) break
      for (let i = 0; i < batch.length; i++) all.push(batch[i])
      if (batch.length < limit) break
      offset += limit
    }
    return all
  }
  const getDate = (record, name) => {
    try {
      const raw = record.get(name)
      if (!raw) return null
      const parsed = Date.parse(String(raw))
      return isNaN(parsed) ? null : parsed
    } catch (err) {
      return null
    }
  }
  const getStr = (record, name) => {
    try {
      return String(record.get(name) || '')
    } catch (err) {
      return ''
    }
  }

  // 1. Pielgrzymki po terminie czystki: end_date + 14 dni + przesunięcie.
  const due = {}
  const pilgrimageIds = []
  const pilgrimages = loadAll('pilgrimages', '', 'end_date')
  for (let i = 0; i < pilgrimages.length; i++) {
    const pg = pilgrimages[i]
    const id = getStr(pg, 'id')
    const endMs = getDate(pg, 'end_date')
    if (endMs === null) {
      warnings.push('Pielgrzymka ' + id + ': brak poprawnej end_date.')
      continue
    }
    let months = parseInt(String(pg.get('retention_months') || '0'), 10)
    if (isNaN(months) || months < 0) months = 0
    if (months > MAX_POSTPONE_MONTHS) {
      warnings.push(
        'Pielgrzymka ' + id + ': retention_months=' + months + ' przycięte do ' + MAX_POSTPONE_MONTHS + '.',
      )
      months = MAX_POSTPONE_MONTHS
    }
    const dueAt = addMonths(new Date(endMs + RETENTION_DAYS * DAY_MS), months).getTime()
    if (nowMs > dueAt) {
      due[id] = true
      pilgrimageIds.push(id)
    }
  }

  const idsByPilgrimage = (collection) => {
    const ids = []
    const rows = loadAll(collection, '', 'created')
    for (let i = 0; i < rows.length; i++) {
      if (due[getStr(rows[i], 'pilgrimage')]) ids.push(getStr(rows[i], 'id'))
    }
    return ids.sort()
  }
  const idsOlderThan = (collection, cutoffMs) => {
    const ids = []
    const rows = loadAll(collection, '', 'created')
    for (let i = 0; i < rows.length; i++) {
      const createdMs = getDate(rows[i], 'created')
      if (createdMs !== null && createdMs < cutoffMs) ids.push(getStr(rows[i], 'id'))
    }
    return ids.sort()
  }

  // 2. Uczestnicy (z PESEL i danymi o zdrowiu) oraz konta pielgrzymów.
  // Konto znika tylko, gdy wszystkie zapisy użytkownika dotyczą pielgrzymek
  // po terminie; personel (admin, opiekun, superadmin) zostaje.
  const participantIds = []
  const candidateUsers = {}
  const keepUsers = {}
  const participants = loadAll('participants', '', 'created')
  for (let i = 0; i < participants.length; i++) {
    const rec = participants[i]
    const userId = getStr(rec, 'user')
    if (due[getStr(rec, 'pilgrimage')]) {
      participantIds.push(getStr(rec, 'id'))
      if (userId) candidateUsers[userId] = true
    } else if (userId) {
      keepUsers[userId] = true
    }
  }
  const userIds = []
  for (const userId in candidateUsers) {
    if (keepUsers[userId]) continue
    try {
      const user = $app.findRecordById('users', userId)
      if (getStr(user, 'role') !== 'user' || user.get('is_superadmin') === true) continue
      if (user.get('demo_all_pilgrimages') === true) continue
      userIds.push(userId)
    } catch (err) {
      // Konto mogło zniknąć wcześniej.
    }
  }

  const scope = {
    pilgrimageIds: pilgrimageIds.sort(),
    participantIds: participantIds.sort(),
    userIds: userIds.sort(),
    // Pokój czatu usuwa kaskadowo wiadomości z załącznikami, reakcje i ankiety.
    chatRoomIds: idsByPilgrimage('chat_rooms'),
    chatPinIds: idsByPilgrimage('chat_pins'),
    chatAttendanceCheckIds: idsByPilgrimage('chat_attendance_checks'),
    pushSubscriptionIds: idsByPilgrimage('push_subscriptions'),
    userPointIds: idsByPilgrimage('user_points'),
    accessLogIds: idsOlderThan('access_logs', nowMs - RETENTION_DAYS * DAY_MS),
    emailMessageIds: idsOlderThan('email_messages', nowMs - RETENTION_DAYS * DAY_MS),
  }

  const out = {
    scope: scope,
    recordCount:
      scope.participantIds.length +
      scope.userIds.length +
      scope.chatRoomIds.length +
      scope.chatPinIds.length +
      scope.chatAttendanceCheckIds.length +
      scope.pushSubscriptionIds.length +
      scope.userPointIds.length +
      scope.accessLogIds.length +
      scope.emailMessageIds.length,
    executed: {
      participants: 0,
      users: 0,
      chatRooms: 0,
      chatPins: 0,
      chatAttendanceChecks: 0,
      pushSubscriptions: 0,
      userPoints: 0,
      accessLogs: 0,
      emailMessages: 0,
      total: 0,
    },
    warnings: warnings,
  }

  if (!execute) return out
  if (!executeEnabled) {
    warnings.push('RETENTION_EXECUTE != true - nic nie usunięto.')
    return out
  }

  const deleteIds = (collection, ids) => {
    let n = 0
    for (let i = 0; i < ids.length; i++) {
      try {
        $app.delete($app.findRecordById(collection, String(ids[i])))
        n++
      } catch (err) {
        // Rekord mógł zniknąć wcześniej (kaskada) - idempotencja.
      }
    }
    return n
  }
  const deleteByUser = (collection, userId) => {
    try {
      const rows = $app.findRecordsByFilter(collection, 'user = {:user}', '', 1000, 0, { user: userId })
      for (let i = 0; i < (rows || []).length; i++) $app.delete(rows[i])
    } catch (err) {
      // Kolekcja może nie istnieć w starszych bazach.
    }
  }

  const ex = out.executed
  ex.chatPins = deleteIds('chat_pins', scope.chatPinIds)
  ex.chatAttendanceChecks = deleteIds('chat_attendance_checks', scope.chatAttendanceCheckIds)
  ex.chatRooms = deleteIds('chat_rooms', scope.chatRoomIds)
  ex.pushSubscriptions = deleteIds('push_subscriptions', scope.pushSubscriptionIds)
  ex.userPoints = deleteIds('user_points', scope.userPointIds)
  ex.participants = deleteIds('participants', scope.participantIds)
  for (let i = 0; i < scope.userIds.length; i++) {
    const userId = scope.userIds[i]
    // Jak w adminDelete.pb.js: dane osobiste konta przed samym kontem.
    deleteByUser('favorites', userId)
    deleteByUser('push_subscriptions', userId)
    deleteByUser('user_points', userId)
    try {
      $app.delete($app.findRecordById('users', userId))
      ex.users++
    } catch (err) {
      warnings.push('Konto ' + userId + ': nie udało się usunąć.')
    }
  }
  ex.accessLogs = deleteIds('access_logs', scope.accessLogIds)
  ex.emailMessages = deleteIds('email_messages', scope.emailMessageIds)
  ex.total =
    ex.participants +
    ex.users +
    ex.chatRooms +
    ex.chatPins +
    ex.chatAttendanceChecks +
    ex.pushSubscriptions +
    ex.userPoints +
    ex.accessLogs +
    ex.emailMessages

  // Log dostępu - dowód, kto i kiedy usunął dane (ADR-0010 pkt 6).
  if (ex.total > 0) {
    try {
      const log = new Record($app.findCollectionByNameOrId('access_logs'), {
        user: actorId && actorId !== 'cron' && actorId !== 'admin' && actorId !== 'superuser' ? actorId : '',
        pilgrimage: '',
        action: 'delete_data',
        record_count: ex.total,
      })
      $app.save(log)
    } catch (logErr) {
      warnings.push('Brak wpisu access_logs dla czystki.')
    }
  }
  return out
}

/**
 * Kasuje wszystkie wpisy starsze niż `cutoffMs`, porcjami po 500 (jedna porcja na dobę
 * nie nadążała przy większym ruchu). Porcja bez żadnego skasowanego wpisu kończy pracę.
 */
function deleteOlderThan(collection, cutoffMs) {
  // PocketBase zapisuje datę ze spacją; z `T` porównanie tekstu kasuje wpisy do doby za wcześnie.
  var cutoff = new Date(cutoffMs).toISOString().replace('T', ' ')
  var deleted = 0
  try {
    for (;;) {
      var rows = $app.findRecordsByFilter(collection, 'created < {:cutoff}', 'created', 500, 0, {
        cutoff: cutoff,
      })
      var before = deleted
      for (var i = 0; i < (rows || []).length; i++) {
        try {
          $app.delete(rows[i])
          deleted++
        } catch (_e) {}
      }
      if (deleted === before || rows.length < 500) return deleted
    }
  } catch (_e) {
    // kolekcja może nie istnieć w starszych bazach
    return deleted
  }
}

function cleanupChatPushOutbox(nowMs) {
  var now = typeof nowMs === 'number' ? nowMs : Date.now()
  var day = 24 * 60 * 60 * 1000
  // Klucze idempotencji są potrzebne tylko przez okno retry kolejki.
  return deleteOlderThan('chat_push_outbox', now - day) + deleteOlderThan('idempotency_keys', now - 7 * day)
}

function cleanupPushOutbox(nowMs) {
  var now = typeof nowMs === 'number' ? nowMs : Date.now()
  // ADR-0012 § 4: wysłane wpisy push_outbox kasujemy po 30 dniach.
  var cutoff = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ')
  var deleted = 0
  try {
    var rows = $app.findRecordsByFilter(
      'push_outbox',
      'sent_at != "" && sent_at < {:cutoff}',
      'sent_at',
      500,
      0,
      { cutoff: cutoff },
    )
    for (var i = 0; i < (rows || []).length; i++) {
      try {
        $app.delete(rows[i])
        deleted++
      } catch (_e) {}
    }
  } catch (_e) {
    // kolekcja może nie istnieć w starszych bazach
  }
  return deleted
}

function cleanupExpiredChatPins(nowMs) {
  var now = typeof nowMs === 'number' ? nowMs : Date.now()
  // PocketBase zapisuje daty ze spacją; ISO z `T` porównuje się leksykalnie
  // błędnie i usuwał przypięcia wygasające tego samego dnia.
  var nowIso = new Date(now).toISOString().replace('T', ' ')
  var deleted = 0
  try {
    var rows = $app.findRecordsByFilter(
      'chat_pins',
      'expires_at != "" && expires_at < {:now}',
      'expires_at',
      500,
      0,
      { now: nowIso },
    )
    for (var i = 0; i < (rows || []).length; i++) {
      try {
        $app.delete(rows[i])
        deleted++
      } catch (_e) {}
    }
  } catch (_e) {
    // kolekcja może nie istnieć w starszych bazach
  }
  return deleted
}

function cleanupExpiredChatDevicePairings(nowMs) {
  var now = typeof nowMs === 'number' ? nowMs : Date.now()
  // Wygasłe, zużyte i unieważnione parowania urządzeń nie mają już wartości;
  // data ze spacją, bo tak PocketBase zapisuje daty (jak w cleanupExpiredChatPins).
  var nowIso = new Date(now).toISOString().replace('T', ' ')
  var deleted = 0
  try {
    var rows = $app.findRecordsByFilter(
      'chat_device_pairings',
      'expires_at < {:now} || status = "consumed" || status = "expired"',
      'expires_at',
      500,
      0,
      { now: nowIso },
    )
    for (var i = 0; i < (rows || []).length; i++) {
      try {
        $app.delete(rows[i])
        deleted++
      } catch (_e) {}
    }
  } catch (_e) {
    // kolekcja może nie istnieć w starszych bazach
  }
  return deleted
}

module.exports = {
  runRetention,
  cleanupChatPushOutbox,
  cleanupPushOutbox,
  cleanupExpiredChatPins,
  cleanupExpiredChatDevicePairings,
}
