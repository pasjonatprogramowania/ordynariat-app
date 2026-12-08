// R-03: logika retencji jako moduł CommonJS (JSVM require).
// Moduł współdzieli $app między cronem a ręcznym uruchomieniem -
// deklaracje z góry pliku hooka nie są widoczne w callbackach.

function runRetention(options) {
  const opts = options || {}
  const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now()
  const execute = opts.execute === true
  const actorId = opts.actorId ? String(opts.actorId) : 'cron'
  const graceDays = (() => {
    const v = parseInt(String($os.getenv('RETENTION_GRACE_DAYS') || '30'), 10)
    return isNaN(v) || v < 0 ? 30 : v
  })()
  const executeEnabled = String($os.getenv('RETENTION_EXECUTE') || 'false').toLowerCase() === 'true'
  const recipient = String($os.getenv('RETENTION_REPORT_TO') || '').trim()
  const warnings = []

  const decodeUtf8 = (raw) => {
    if (typeof raw === 'string') return raw
    const bytes = []
    try {
      const n = raw.length
      for (let i = 0; i < n; i++) bytes.push(raw[i] & 0xff)
    } catch (err) {
      return ''
    }
    let out = ''
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]
      if (b < 0x80) out += String.fromCharCode(b)
      else if ((b & 0xe0) === 0xc0 && i + 1 < bytes.length) {
        out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f))
        i++
      } else if ((b & 0xf0) === 0xe0 && i + 2 < bytes.length) {
        out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f))
        i += 2
      } else if ((b & 0xf8) === 0xf0 && i + 3 < bytes.length) {
        const cp =
          ((b & 0x07) << 18) |
          ((bytes[i + 1] & 0x3f) << 12) |
          ((bytes[i + 2] & 0x3f) << 6) |
          (bytes[i + 3] & 0x3f)
        out += String.fromCodePoint(cp)
        i += 3
      } else out += '?'
    }
    return out
  }
  const iso = (ms) => new Date(ms).toISOString()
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

  // 1. Wyliczenie zakresu - pielgrzymki zakończone i po retencji.
  const duePilgrimages = {}
  const pilgrimageIds = []
  const pilgrimages = loadAll('pilgrimages', '', 'end_date')
  for (let i = 0; i < pilgrimages.length; i++) {
    const pg = pilgrimages[i]
    const endMs = getDate(pg, 'end_date')
    if (endMs === null) {
      warnings.push('Pielgrzymka ' + getStr(pg, 'id') + ': brak poprawnej end_date.')
      continue
    }
    let months = parseInt(String(pg.get('retention_months') || '12'), 10)
    if (isNaN(months)) months = 12
    if (months > 12) {
      warnings.push(
        'Pielgrzymka ' + getStr(pg, 'id') + ': retention_months=' + months + ' odrzucone (max 12).',
      )
      months = 12
    }
    if (months < 0) months = 0
    const dueAt = addMonths(new Date(endMs), months).getTime()
    if (nowMs > dueAt) {
      duePilgrimages[getStr(pg, 'id')] = true
      pilgrimageIds.push(getStr(pg, 'id'))
    }
  }

  const participantIds = []
  let oldest = null
  let newest = null
  const participants = loadAll('participants', '', 'created')
  for (let i = 0; i < participants.length; i++) {
    const rec = participants[i]
    if (!duePilgrimages[getStr(rec, 'pilgrimage')]) continue
    participantIds.push(getStr(rec, 'id'))
    const createdMs = getDate(rec, 'created')
    if (createdMs !== null) {
      if (oldest === null || createdMs < oldest) oldest = createdMs
      if (newest === null || createdMs > newest) newest = createdMs
    }
  }

  // Czat pielgrzymki: pokoje, przypięcia i sprawdzenia obecności należą do
  // pielgrzymki, więc retencja musi objąć je razem z uczestnikami.
  const chatRoomIds = []
  const chatPinIds = []
  const chatAttendanceCheckIds = []
  const collectByPilgrimage = (collection, target) => {
    const rows = loadAll(collection, '', 'created')
    for (let i = 0; i < rows.length; i++) {
      if (duePilgrimages[getStr(rows[i], 'pilgrimage')]) target.push(getStr(rows[i], 'id'))
    }
  }
  collectByPilgrimage('chat_rooms', chatRoomIds)
  collectByPilgrimage('chat_pins', chatPinIds)
  collectByPilgrimage('chat_attendance_checks', chatAttendanceCheckIds)

  const accessCutoff = addMonths(new Date(nowMs), -12).getTime()
  const accessLogIds = []
  const accessLogs = loadAll('access_logs', '', 'created')
  for (let i = 0; i < accessLogs.length; i++) {
    const createdMs = getDate(accessLogs[i], 'created')
    if (createdMs !== null && createdMs < accessCutoff) accessLogIds.push(getStr(accessLogs[i], 'id'))
  }

  const emailCutoff = nowMs - 90 * 24 * 60 * 60 * 1000
  const emailMessageIds = []
  const emailMessages = loadAll('email_messages', '', 'created')
  for (let i = 0; i < emailMessages.length; i++) {
    const createdMs = getDate(emailMessages[i], 'created')
    if (createdMs !== null && createdMs < emailCutoff) emailMessageIds.push(getStr(emailMessages[i], 'id'))
  }

  const scope = {
    pilgrimageIds: pilgrimageIds.sort(),
    participantIds: participantIds.sort(),
    accessLogIds: accessLogIds.sort(),
    emailMessageIds: emailMessageIds.sort(),
    chatRoomIds: chatRoomIds.sort(),
    chatPinIds: chatPinIds.sort(),
    chatAttendanceCheckIds: chatAttendanceCheckIds.sort(),
    participantCount: participantIds.length,
    accessLogCount: accessLogIds.length,
    emailMessageCount: emailMessageIds.length,
    chatRoomCount: chatRoomIds.length,
    chatPinCount: chatPinIds.length,
    chatAttendanceCheckCount: chatAttendanceCheckIds.length,
    oldestRecordAt: oldest === null ? null : iso(oldest),
    newestRecordAt: newest === null ? null : iso(newest),
    warnings: warnings,
  }
  const hashInput = JSON.stringify({
    p: scope.participantIds,
    a: scope.accessLogIds,
    e: scope.emailMessageIds,
    g: scope.pilgrimageIds,
    cr: scope.chatRoomIds,
    cp: scope.chatPinIds,
    ca: scope.chatAttendanceCheckIds,
  })
  const scopeHash = $security.sha256(hashInput)
  const recordCount =
    scope.participantCount +
    scope.accessLogCount +
    scope.emailMessageCount +
    scope.chatRoomCount +
    scope.chatPinCount +
    scope.chatAttendanceCheckCount

  const out = {
    created: false,
    reportId: null,
    plannedFor: null,
    recordCount: recordCount,
    executed: {
      participants: 0,
      accessLogs: 0,
      emailMessages: 0,
      chatRooms: 0,
      chatPins: 0,
      chatAttendanceChecks: 0,
      total: 0,
    },
    warnings: warnings,
  }

  // 2. Raport - idempotentnie po scope_hash.
  let report = null
  try {
    const existing = $app.findRecordsByFilter('retention_reports', 'scope_hash = {:hash}', '-created', 1, 0, {
      hash: scopeHash,
    })
    if (existing && existing.length > 0) report = existing[0]
  } catch (err) {
    report = null
  }
  if (!report) {
    try {
      const reportCol = $app.findCollectionByNameOrId('retention_reports')
      report = new Record(reportCol, {
        scope_hash: scopeHash,
        planned_for: iso(nowMs + graceDays * 24 * 60 * 60 * 1000),
        record_count: recordCount,
        anonymized_count: 0,
        scope_json: scope,
        status: 'planned',
      })
      $app.save(report)
      out.created = true
    } catch (err) {
      // Unikalny indeks mógł wygrać wyścig - czytamy istniejący raport.
      try {
        const existing = $app.findRecordsByFilter(
          'retention_reports',
          'scope_hash = {:hash}',
          '-created',
          1,
          0,
          { hash: scopeHash },
        )
        if (existing && existing.length > 0) report = existing[0]
      } catch (err2) {
        report = null
      }
      if (!report) throw err
    }
  }
  out.reportId = report ? getStr(report, 'id') : null
  out.plannedFor = report ? String(report.get('planned_for') || '') : null

  // 3. E-mail raportu (bez danych osobowych - tylko liczby i identyfikatory).
  if (recipient) {
    try {
      const settings = $app.settings()
      const message = new MailerMessage({
        from: {
          address: String(
            (settings.meta && settings.meta.senderAddress) ||
              $os.getenv('MAIL_FROM') ||
              'noreply@example.com',
          ),
          name: String((settings.meta && settings.meta.senderName) || 'Ordynariat'),
        },
        to: [{ address: recipient }],
        subject: 'Raport retencyjny: ' + recordCount + ' rekordów do usunięcia',
        text:
          'Zaplanowano usunięcie ' +
          recordCount +
          ' rekordów (uczestnicy: ' +
          scope.participantCount +
          ', logi dostępu: ' +
          scope.accessLogCount +
          ', e-maile: ' +
          scope.emailMessageCount +
          ').\nPlanowane wykonanie: ' +
          out.plannedFor +
          '.\nRaport ID: ' +
          out.reportId,
      })
      $app.newMailClient().send(message)
    } catch (mailErr) {
      warnings.push(
        'Nie udało się wysłać raportu e-mail: ' + (mailErr && mailErr.message ? mailErr.message : 'błąd'),
      )
    }
  } else {
    warnings.push('Brak RETENTION_REPORT_TO - raport zapisany, e-mail niewysłany.')
  }

  // 4. Egzekucja - tylko raporty po karencji i tylko przy RETENTION_EXECUTE=true.
  if (execute && executeEnabled) {
    const allReports = loadAll('retention_reports', '', '-planned_for')
    const dueReports = []
    for (let i = 0; i < allReports.length; i++) {
      const status = getStr(allReports[i], 'status')
      if (status !== 'planned' && status !== 'approved') continue
      const planned = getDate(allReports[i], 'planned_for')
      if (status === 'approved' || (planned !== null && planned <= nowMs)) dueReports.push(allReports[i])
    }
    for (let r = 0; r < dueReports.length; r++) {
      const candidate = dueReports[r]
      const candidateId = getStr(candidate, 'id')
      let candidateScope = null
      try {
        candidateScope = JSON.parse(decodeUtf8(candidate.get('scope_json')))
      } catch (parseErr) {
        candidateScope = null
      }
      if (!candidateScope) {
        warnings.push('Raport ' + candidateId + ': niepoprawny scope_json - pominięty.')
        continue
      }
      let deleted = 0
      let deletedParticipants = 0
      let deletedAccessLogs = 0
      let deletedEmails = 0
      const deleteIds = (collection, ids, counter) => {
        if (!ids) return 0
        let n = 0
        for (let i = 0; i < ids.length; i++) {
          try {
            const rec = $app.findRecordById(collection, String(ids[i]))
            $app.delete(rec)
            n++
          } catch (err) {
            // Rekord mógł zniknąć wcześniej - idempotencja.
          }
        }
        void counter
        return n
      }
      deletedParticipants = deleteIds('participants', candidateScope.participantIds, 'p')
      deletedAccessLogs = deleteIds('access_logs', candidateScope.accessLogIds, 'a')
      deletedEmails = deleteIds('email_messages', candidateScope.emailMessageIds, 'e')
      const deletedChatPins = deleteIds('chat_pins', candidateScope.chatPinIds, 'pins')
      const deletedChatChecks = deleteIds(
        'chat_attendance_checks',
        candidateScope.chatAttendanceCheckIds,
        'checks',
      )
      // Pokój czatu usuwa kaskadowo wiadomości, reakcje, ankiety i wpisy obecności.
      const deletedChatRooms = deleteIds('chat_rooms', candidateScope.chatRoomIds, 'rooms')
      deleted =
        deletedParticipants +
        deletedAccessLogs +
        deletedEmails +
        deletedChatPins +
        deletedChatChecks +
        deletedChatRooms

      try {
        candidate.set('status', 'executed')
        candidate.set('executed_at', iso(nowMs))
        candidate.set('executed_by', actorId)
        $app.save(candidate)
      } catch (saveErr) {
        warnings.push('Raport ' + candidateId + ': nie udało się oznaczyć jako executed.')
      }

      // Log dostępu - dowód, kto i kiedy usunął dane (ADR-0010 pkt 6).
      try {
        const log = new Record($app.findCollectionByNameOrId('access_logs'), {
          user:
            actorId && actorId !== 'cron' && actorId !== 'admin' && actorId !== 'superuser' ? actorId : '',
          pilgrimage: '',
          action: 'delete_data',
          record_count: deleted,
        })
        $app.save(log)
      } catch (logErr) {
        warnings.push('Raport ' + candidateId + ': brak wpisu access_logs.')
      }

      out.executed.participants += deletedParticipants
      out.executed.accessLogs += deletedAccessLogs
      out.executed.emailMessages += deletedEmails
      out.executed.chatRooms += deletedChatRooms
      out.executed.chatPins += deletedChatPins
      out.executed.chatAttendanceChecks += deletedChatChecks
      out.executed.total += deleted
    }
  } else if (execute && !executeEnabled) {
    warnings.push('RETENTION_EXECUTE != true - raport utworzony, nic nie usunięto.')
  }

  out.warnings = warnings
  out.scopeHash = scopeHash
  return out
}

function cleanupChatPushOutbox(nowMs) {
  var now = typeof nowMs === 'number' ? nowMs : Date.now()
  var cutoff = new Date(now - 24 * 60 * 60 * 1000).toISOString()
  var deleted = 0
  try {
    var rows = $app.findRecordsByFilter('chat_push_outbox', 'created < {:cutoff}', 'created', 500, 0, {
      cutoff: cutoff,
    })
    for (var i = 0; i < (rows || []).length; i++) {
      try {
        $app.delete(rows[i])
        deleted++
      } catch (_e) {}
    }
  } catch (_e) {
    // kolekcja może nie istnieć w starszych bazach
  }
  // Klucze idempotencji są potrzebne tylko przez okno retry kolejki.
  try {
    const keysCutoff = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString()
    const keys = $app.findRecordsByFilter('idempotency_keys', 'created < {:cutoff}', 'created', 500, 0, {
      cutoff: keysCutoff,
    })
    for (var k = 0; k < (keys || []).length; k++) {
      try {
        $app.delete(keys[k])
        deleted++
      } catch (_e) {}
    }
  } catch (_e) {
    // kolekcja może nie istnieć w starszych bazach
  }
  return deleted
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

module.exports = { runRetention, cleanupChatPushOutbox, cleanupPushOutbox, cleanupExpiredChatPins }
