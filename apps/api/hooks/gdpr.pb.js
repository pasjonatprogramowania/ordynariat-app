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
      thirdPartyNotice:
        'Pola emergency_contact_name i emergency_contact_phone zawierają dane osoby trzeciej wskazanej przez Ciebie.',
    }
    const count =
      1 +
      data.participants.length +
      data.favorites.length +
      data.userPoints.length +
      data.pushSubscriptions.length +
      data.accessLogs.length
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
    const token = $security
      .sha256(String(Date.now()) + ':' + accountEmail + ':' + Math.random().toString(36).slice(2))
      .slice(0, 40)
    const code = String(
      parseInt($security.sha256(token + ':' + String(Date.now())).slice(0, 8), 16) % 1000000,
    ).padStart(6, '0')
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
    const account = $app.findRecordById('users', userId)
    $app.delete(account)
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
  const created = gdpr.createRequest(kind, String(user.id), String(body.notes || ''))
  if (!created) return e.json(500, { code: 'request_failed' })
  return e.json(200, created)
})

// --- Endpoint testowy (tylko poza produkcją) -------------------------
routerAdd('GET', '/api/ordynariat/test/last-deletion-code', (e) => {
  const gdpr = require(__hooks + '/lib/gdpr.js')
  if (String($os.getenv('APP_ENV') || 'development') === 'production') {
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
  let result = 'ok'
  try {
    e.next()
    // R-08: udane logowanie zeruje licznik nadużyć OTP dla tego adresu.
    try {
      const email = e.record
        ? String(e.record.get('email') || '')
            .trim()
            .toLowerCase()
        : ''
      if (email) {
        const at = email.lastIndexOf('@')
        void at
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
  } catch (err) {
    result = 'failed'
    throw err
  } finally {
    try {
      console.log('auth_result event=auth status=' + result)
    } catch (logErr) {}
  }
})
