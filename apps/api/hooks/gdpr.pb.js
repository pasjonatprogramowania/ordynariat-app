// R-04: prawa osób - eksport własnych danych, wniosek o usunięcie konta
// i potwierdzenie kodem (dwa kroki), rejestr wniosków z terminem 30 dni.
//
// Zasady:
// - eksport zawiera wyłącznie dane zalogowanego użytkownika i ani jednego
//   rekordu innej osoby;
// - usunięcie wymaga przepisania adresu i kodu wysłanego na ten adres;
// - każde zdarzenie trafia do access_logs i data_requests;
// - kod nie jest logowany ani zwracany w odpowiedzi produkcyjnej.
//
// UWAGA JSVM: logika w globalThis, bo deklaracje z góry pliku nie są widoczne
// w callbackach hooków.
console.log('HOOKLOAD gdpr.pb.js')

// --- Eksport własnych danych -----------------------------------------
routerAdd('GET', '/api/ordynariat/gdpr/export', (e) => {
  const gdpr = require(__hooks + '/lib/gdpr.js')
  let user = null
  try {
    user = e.auth || null
  } catch (err) {
    user = null
  }
  if (!user || !user.id) return e.noContent(401)
  const userId = String(user.id)
  try {
    const userData = gdpr.recordToExport(user)
    const data = gdpr.collect(userId)
    const payload = {
      exportedAt: new Date().toISOString(),
      formatVersion: 1,
      subject: 'user',
      user: userData,
      participants: data.participants,
      favorites: data.favorites,
      userPoints: data.userPoints,
      pushSubscriptions: data.pushSubscriptions,
      accessLogs: data.accessLogs,
      chatMessages: data.chatMessages || [],
      chatReactions: data.chatReactions || [],
      chatPolls: data.chatPolls || [],
      chatPollVotes: data.chatPollVotes || [],
      chatPins: data.chatPins || [],
      chatRoomPrefs: data.chatRoomPrefs || [],
      chatDirectRooms: data.chatDirectRooms || [],
      chatAttendanceEntries: data.chatAttendanceEntries || [],
      chatAttendanceChecks: data.chatAttendanceChecks || [],
      chatPushOutbox: data.chatPushOutbox || [],
      thirdPartyNotice:
        'Pola emergency_contact_name i emergency_contact_phone zawierają dane osoby trzeciej wskazanej przez Ciebie. Wiadomości czatu mogą zawierać treści udostępnione innym uczestnikom.',
    }
    const count =
      1 +
      data.participants.length +
      data.favorites.length +
      data.userPoints.length +
      data.pushSubscriptions.length +
      data.accessLogs.length +
      (data.chatMessages || []).length +
      (data.chatReactions || []).length +
      (data.chatPolls || []).length +
      (data.chatPollVotes || []).length +
      (data.chatPins || []).length +
      (data.chatRoomPrefs || []).length +
      (data.chatDirectRooms || []).length +
      (data.chatAttendanceEntries || []).length +
      (data.chatAttendanceChecks || []).length +
      (data.chatPushOutbox || []).length
    gdpr.logAccess('export_own_data', userId, count, '')
    gdpr.createRequest('export', userId, 'Eksport własnych danych')
    return e.json(200, payload)
  } catch (err) {
    return e.json(500, { code: 'export_failed' })
  }
})

// --- Wniosek o usunięcie konta (krok 1) -------------------------------
routerAdd('POST', '/api/ordynariat/gdpr/deletion-request', (e) => {
  const gdpr = require(__hooks + '/lib/gdpr.js')
  let info = null
  try {
    info = e.requestInfo()
  } catch (err) {
    info = null
  }
  const user = e.auth || (info && info.auth) || null
  if (!user || !user.id) return e.noContent(401)
  const body = (info && info.body) || {}
  const norm = (value) => (value === null || value === undefined ? '' : String(value)).trim()
  const email = norm(body.email).toLowerCase()
  const confirmText = norm(body.confirmText).toLowerCase()
  let accountEmail = ''
  try {
    accountEmail = norm(user.get('email')).toLowerCase()
  } catch (err) {
    accountEmail = ''
  }
  if (!accountEmail) return e.json(400, { code: 'email_required' })
  if (email !== accountEmail || confirmText !== accountEmail) {
    return e.json(400, { code: 'confirmation_mismatch' })
  }
  try {
    const nowIso = new Date().toISOString().replace('T', ' ')
    let active = []
    try {
      active = $app.findRecordsByFilter(
        'deletion_tokens',
        'user = {:user} && confirmed != true && expires_at > {:now}',
        '',
        5,
        0,
        { user: String(user.id), now: nowIso },
      )
    } catch (err) {
      active = []
    }
    if (active && active.length >= 3) {
      return e.json(429, { code: 'too_many_requests' })
    }
    const token = $security
      .sha256(String(Date.now()) + ':' + accountEmail + ':' + Math.random().toString(36).slice(2))
      .slice(0, 40)
    // Kod musi być nieprzewidywalny: token i expiresAt wracają do klienta,
    // więc kod nie może być funkcją żadnego z nich.
    const code = String($security.randomStringWithAlphabet(6, '0123456789'))
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString()
    const record = new Record($app.findCollectionByNameOrId('deletion_tokens'), {
      user: String(user.id),
      token_hash: $security.sha256(token),
      code_hash: $security.sha256(code + ':' + token),
      expires_at: expiresAt,
      attempts: 0,
      confirmed: false,
    })
    $app.save(record)
    gdpr.sendDeletionCode(accountEmail, token, code)
    gdpr.createRequest('erasure', String(user.id), 'Wniosek o usunięcie konta')
    return e.json(200, { token: token, expiresAt: expiresAt })
  } catch (err) {
    return e.json(500, { code: 'deletion_request_failed' })
  }
})

// --- Potwierdzenie usunięcia kodem (krok 2) ---------------------------
routerAdd('POST', '/api/ordynariat/gdpr/deletion-confirm', (e) => {
  const gdpr = require(__hooks + '/lib/gdpr.js')
  let info = null
  try {
    info = e.requestInfo()
  } catch (err) {
    info = null
  }
  const user = e.auth || (info && info.auth) || null
  if (!user || !user.id) return e.noContent(401)
  const body = (info && info.body) || {}
  const norm = (value) => (value === null || value === undefined ? '' : String(value)).trim()
  const token = norm(body.token)
  const code = norm(body.otpCode)
  if (!token || !/^\d{6}$/.test(code)) return e.json(400, { code: 'invalid_code' })
  const userId = String(user.id)

  let row = null
  try {
    const rows = $app.findRecordsByFilter(
      'deletion_tokens',
      'token_hash = {:hash} && user = {:user} && confirmed != true',
      '-created',
      1,
      0,
      { hash: $security.sha256(token), user: userId },
    )
    if (rows && rows.length > 0) row = rows[0]
  } catch (err) {
    row = null
  }
  if (!row) return e.json(400, { code: 'invalid_token' })

  let expires = 0
  try {
    expires = Date.parse(String(row.get('expires_at') || ''))
  } catch (err) {
    expires = 0
  }
  if (isNaN(expires) || Date.now() > expires) return e.json(400, { code: 'token_expired' })

  let attempts = 0
  try {
    attempts = Number(row.get('attempts') || 0)
  } catch (err) {
    attempts = 0
  }
  if (attempts >= 5) return e.json(429, { code: 'too_many_attempts' })

  const expected = (() => {
    try {
      return String(row.get('code_hash') || '')
    } catch (err) {
      return ''
    }
  })()
  if (expected !== $security.sha256(code + ':' + token)) {
    try {
      row.set('attempts', attempts + 1)
      $app.save(row)
    } catch (err) {}
    return e.json(400, { code: 'invalid_code' })
  }

  // Ostatnie konto superadministratora nie może zostać usunięte także przez
  // proces RODO (S-06) - bez tego kroku DELETE omijałby blokadę w hooku kont.
  let account = null
  try {
    account = $app.findRecordById('users', userId)
    if (account.get('is_superadmin') === true) {
      const supers = $app.findRecordsByFilter('users', 'is_superadmin = true', '', 2, 0)
      if (!supers || supers.length <= 1) return e.json(403, { code: 'last_superadmin' })
    }
  } catch (err) {
    return e.json(404, { code: 'account_not_found' })
  }
  const accountEmail = String(account.get('email') || '')
    .trim()
    .toLowerCase()

  try {
    row.set('confirmed', true)
    $app.save(row)
  } catch (err) {}

  // Twarde usunięcie danych właściciela konta; statystyki zostają wyłącznie
  // jako liczby w access_logs (bez danych identyfikujących).
  let deleted = 0
  const removeAll = (collection, ids) => {
    for (let i = 0; i < ids.length; i++) {
      try {
        const record = $app.findRecordById(collection, String(ids[i]))
        $app.delete(record)
        deleted += 1
      } catch (err) {}
    }
  }
  try {
    const collected = gdpr.collect(userId)
    removeAll(
      'participants',
      collected.participants.map((item) => item.id),
    )
    removeAll(
      'favorites',
      collected.favorites.map((item) => item.id),
    )
    removeAll(
      'user_points',
      collected.userPoints.map((item) => item.id),
    )
    removeAll(
      'push_subscriptions',
      collected.pushSubscriptions.map((item) => item.id),
    )
    removeAll(
      'chat_reactions',
      (collected.chatReactions || []).map((item) => item.id),
    )
    removeAll(
      'chat_poll_votes',
      (collected.chatPollVotes || []).map((item) => item.id),
    )
    removeAll(
      'chat_messages',
      (collected.chatMessages || []).map((item) => item.id),
    )
    removeAll(
      'chat_polls',
      (collected.chatPolls || []).map((item) => item.id),
    )
    removeAll(
      'chat_pins',
      (collected.chatPins || []).map((item) => item.id),
    )
    removeAll(
      'chat_room_prefs',
      (collected.chatRoomPrefs || []).map((item) => item.id),
    )
    removeAll(
      'chat_push_outbox',
      (collected.chatPushOutbox || []).map((item) => item.id),
    )
    removeAll(
      'chat_attendance_entries',
      (collected.chatAttendanceEntries || []).map((item) => item.id),
    )
    removeAll(
      'chat_attendance_checks',
      (collected.chatAttendanceChecks || []).map((item) => item.id),
    )
    // E-maile wysłane na adres są danymi osobowymi — usuwamy je przed kontem.
    try {
      for (let guard = 0; guard < 200; guard++) {
        const emailRows = $app.findRecordsByFilter('email_messages', 'to = {:email}', '-created', 500, 0, {
          email: accountEmail,
        })
        if (!emailRows || emailRows.length === 0) break
        for (let e = 0; e < emailRows.length; e++) {
          try {
            $app.delete(emailRows[e])
            deleted += 1
          } catch (err) {}
        }
        if (emailRows.length < 500) break
      }
    } catch (err) {}
    // Logi dostępu zachowujemy jako dowód, ale bez identyfikatora osoby.
    try {
      for (let guard = 0; guard < 200; guard++) {
        const logs = $app.findRecordsByFilter('access_logs', 'user = {:user}', '', 500, 0, {
          user: userId,
        })
        if (!logs || logs.length === 0) break
        for (let l = 0; l < logs.length; l++) {
          logs[l].set('user', '')
          $app.save(logs[l])
        }
        if (logs.length < 500) break
      }
    } catch (err) {}
    for (let d = 0; d < (collected.chatDirectRooms || []).length; d++) {
      try {
        const roomRec = $app.findRecordById('chat_rooms', String(collected.chatDirectRooms[d].id))
        const helpers = require(__hooks + '/lib/chatHelpers.js')
        const members = helpers.readStringArrayField(roomRec, 'dm_participants').filter((id) => id !== userId)
        if (members.length === 0) {
          $app.delete(roomRec)
          deleted += 1
        } else {
          roomRec.set('dm_participants', members)
          try {
            let labels = roomRec.get('dm_labels')
            if (typeof labels === 'string') labels = JSON.parse(labels || '{}')
            if (labels && typeof labels === 'object') {
              delete labels[userId]
              roomRec.set('dm_labels', labels)
            }
          } catch (labelErr) {}
          $app.save(roomRec)
        }
      } catch (err) {}
    }
    try {
      const tokens = $app.findRecordsByFilter('deletion_tokens', 'user = {:user}', '', 50, 0, {
        user: userId,
      })
      for (let i = 0; i < tokens.length; i++) {
        try {
          $app.delete(tokens[i])
        } catch (err) {}
      }
    } catch (err) {}
    gdpr.logAccess('delete_data', userId, deleted, '')
    try {
      const requests = $app.findRecordsByFilter(
        'data_requests',
        "user = {:user} && kind = 'erasure' && status = 'open'",
        '-created',
        50,
        0,
        { user: userId },
      )
      for (let i = 0; i < requests.length; i++) {
        try {
          requests[i].set('status', 'done')
          $app.save(requests[i])
        } catch (err) {}
      }
    } catch (err) {}
    $app.delete(account)
    try {
      gdpr.clearDeletionCode(token)
    } catch (clearErr) {}
    return e.noContent(204)
  } catch (err) {
    return e.json(500, { code: 'deletion_failed' })
  }
})

// --- Wnioski o pozostałe prawa ---------------------------------------
routerAdd('POST', '/api/ordynariat/gdpr/request', (e) => {
  const gdpr = require(__hooks + '/lib/gdpr.js')
  let info = null
  try {
    info = e.requestInfo()
  } catch (err) {
    info = null
  }
  const user = e.auth || (info && info.auth) || null
  if (!user || !user.id) return e.noContent(401)
  const body = (info && info.body) || {}
  const kind = String(body.kind || '').trim()
  const allowed = ['access', 'rectification', 'export', 'erasure', 'restriction', 'objection']
  if (allowed.indexOf(kind) === -1) return e.json(400, { code: 'invalid_kind' })
  const notes = String(body.notes || '').slice(0, 1000)
  // Limit wniosków: 10 na dobę na konto (spam nie może zalać rejestru RODO).
  try {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().replace('T', ' ')
    const recent = $app.findRecordsByFilter(
      'data_requests',
      'user = {:user} && created > {:since}',
      '',
      11,
      0,
      { user: String(user.id), since: since },
    )
    if (recent && recent.length >= 10) return e.json(429, { code: 'too_many_requests' })
  } catch (err) {}
  const created = gdpr.createRequest(kind, String(user.id), notes)
  if (!created) return e.json(500, { code: 'request_failed' })
  return e.json(200, created)
})

// --- Endpoint testowy (S-01: tylko poza produkcją i z jawną flagą) -----
const gdprTestEndpoint = require(__hooks + '/lib/otp-test-endpoint.js')
if (
  gdprTestEndpoint.isOtpTestEndpointEnabled($os.getenv('APP_ENV'), $os.getenv('OTP_TEST_ENDPOINT_ENABLED'))
) {
  routerAdd('GET', '/api/ordynariat/test/last-deletion-code', (e) => {
    const gdpr = require(__hooks + '/lib/gdpr.js')
    const testEndpoint = require(__hooks + '/lib/otp-test-endpoint.js')
    if (
      !testEndpoint.isOtpTestEndpointEnabled($os.getenv('APP_ENV'), $os.getenv('OTP_TEST_ENDPOINT_ENABLED'))
    ) {
      return e.noContent(404)
    }
    let token = ''
    try {
      const info = e.requestInfo()
      token = String((info && info.query && info.query.token) || '')
    } catch (err) {
      token = ''
    }
    const code = gdpr.getDeletionCode(token)
    if (!code) return e.noContent(404)
    return e.json(200, { code: code })
  })
}

// --- Terminy wniosków: cron oznacza przekroczone 30 dni -----------------
$app.cron().add('data-requests-overdue', '10 3 * * *', () => {
  try {
    const now = new Date().toISOString().replace('T', ' ')
    const rows = $app.findRecordsByFilter(
      'data_requests',
      "status = 'open' && due_at < {:now}",
      'due_at',
      200,
      0,
      { now: now },
    )
    for (let i = 0; i < rows.length; i++) {
      rows[i].set('status', 'overdue')
      $app.save(rows[i])
    }
  } catch (err) {
    console.log('data-requests-overdue: zadanie nieudane')
  }
})

// --- Logowanie wyników uwierzytelniania bez danych osobowych (R-05) ----
// Ten hook nie loguje kodów ani adresów; wynik trafia wyłącznie jako status.
onRecordAuthRequest((e) => {
  const LOCK_AFTER = 5
  const WINDOW_SECONDS = 900
  let result = 'ok'
  let lockKey = ''
  const nowIso = () => new Date().toISOString()
  try {
    const info = e.requestInfo()
    const body = (info && info.body) || {}
    // auth-with-otp: pole `password` to kod, `otpId` identyfikuje próbę.
    if (body && body.otpId) lockKey = $security.sha256('otp-lock:' + String(body.otpId))
  } catch (err) {
    lockKey = ''
  }
  const since = () => new Date(Date.now() - WINDOW_SECONDS * 1000).toISOString().replace('T', ' ')
  const findLock = () => {
    if (!lockKey) return null
    try {
      const rows = $app.findRecordsByFilter(
        'security_events',
        "type = 'otp_lockout' && email_hash = {:hash} && occurred_at > {:since}",
        '-occurred_at',
        1,
        0,
        { hash: lockKey, since: since() },
      )
      return rows && rows.length > 0 ? rows[0] : null
    } catch (err) {
      return null
    }
  }
  try {
    const existing = findLock()
    if (existing && Number(existing.get('count') || 0) >= LOCK_AFTER) {
      throw new ApiError(429, 'Zbyt wiele prób kodu. Poproś o nowy kod.')
    }
    e.next()
    result = 'ok'
    // R-08: udane logowanie zeruje licznik nadużyć OTP dla tego adresu.
    try {
      const email = e.record
        ? String(e.record.get('email') || '')
            .trim()
            .toLowerCase()
        : ''
      if (email) {
        const pepper =
          String($os.getenv('CONSENT_IP_PEPPER') || '').trim() ||
          String($os.getenv('OTP_IP_SALT') || '').trim() ||
          'ordynariat-dev-pepper'
        const emailHash = $security.sha256(email + ':' + pepper)
        const rows = $app.findRecordsByFilter(
          'security_events',
          "type = 'otp_abuse' && email_hash = {:hash}",
          '-occurred_at',
          20,
          0,
          { hash: emailHash },
        )
        for (let i = 0; i < rows.length; i++) {
          rows[i].set('count', 0)
          $app.save(rows[i])
        }
      }
    } catch (resetErr) {
      // Reset licznika nie może blokować logowania.
    }
    // Udane logowanie czyści blokadę dla tego otpId.
    try {
      if (lockKey) {
        const rows = $app.findRecordsByFilter(
          'security_events',
          "type = 'otp_lockout' && email_hash = {:hash}",
          '',
          20,
          0,
          { hash: lockKey },
        )
        for (let i = 0; i < rows.length; i++) $app.delete(rows[i])
      }
    } catch (clearErr) {}
  } catch (err) {
    result = 'failed'
    // Nieudana próba zwiększa licznik dla tego samego otpId.
    try {
      if (lockKey) {
        const existing = findLock()
        if (existing) {
          existing.set('count', Number(existing.get('count') || 0) + 1)
          existing.set('occurred_at', nowIso())
          $app.save(existing)
        } else {
          const created = new Record($app.findCollectionByNameOrId('security_events'), {
            type: 'otp_lockout',
            email_hash: lockKey,
            count: 1,
            window_seconds: WINDOW_SECONDS,
            occurred_at: nowIso(),
            details: 'limit prob kodu OTP',
          })
          $app.save(created)
        }
      }
    } catch (lockErr) {}
    throw err
  } finally {
    try {
      console.log('auth_result event=auth status=' + result)
    } catch (logErr) {}
  }
})
