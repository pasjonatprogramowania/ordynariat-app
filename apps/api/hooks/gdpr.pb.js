// Logowanie wyników uwierzytelniania i blokada wielokrotnych prób kodu OTP (R-05, R-08).
//
// Decyzja ADR-0085 (#495): usunięto samoobsługowe endpointy RODO (eksport, wniosek
// o usunięcie, wniosek o inne prawa, cron zaległych wniosków). Edycja i usuwanie
// danych uczestnika oraz konta odbywają się wyłącznie przez administratora.
//
// Hook nie loguje kodów ani adresów; wynik trafia wyłącznie jako status.
console.log('HOOKLOAD gdpr.pb.js')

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
