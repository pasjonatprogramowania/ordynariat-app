// Opinia z ankiety (source = anonymous_survey) jest przyjmowana tylko od
// zalogowanego użytkownika i tylko wtedy, gdy administrator włączył ją
// w rekordzie `feedback_settings` (ADR-0025).
//
// UI sprawdza login i flagę przed pokazaniem formularza, ale publiczny
// createRule kolekcji `feedback` pozwala wysłać żądanie z pominięciem UI -
// dlatego obie bramki muszą być także po stronie serwera. Zgłoszenia błędów
// w pieśniach (source = song_report) pozostają publiczne i nie są objęte
// przełącznikiem.
//
// JSVM: wszystko wewnątrz callbacka; brak rekordu albo błąd odczytu traktujemy
// jak wyłączone (fail-closed). `ForbiddenError` rzuca w JSVM TypeError,
// sprawdzony konstruktor to ApiError(403, ...).
onRecordCreateRequest((e) => {
  // Limit zgłoszeń na adres IP: feedback jest publiczny, więc bez licznika
  // pojedynczy klient może zalać kolejkę. Licznik w security_events jest
  // wspólny dla procesów (in-memory gubiłby się przy restarcie).
  try {
    const ip = (() => {
      try {
        return typeof e.realIP === 'function' ? String(e.realIP()) : String(e.realIP || '')
      } catch (err) {
        return ''
      }
    })()
    const pepper =
      String($os.getenv('CONSENT_IP_PEPPER') || '').trim() ||
      String($os.getenv('OTP_IP_SALT') || '').trim() ||
      'ordynariat-dev-pepper'
    const ipHash = $security.sha256('feedback:' + ip + ':' + pepper)
    const since = new Date(Date.now() - 3600 * 1000).toISOString().replace('T', ' ')
    let event = null
    try {
      const rows = $app.findRecordsByFilter(
        'security_events',
        "type = 'rate_limit' && ip_hash = {:hash} && occurred_at > {:since}",
        '-occurred_at',
        1,
        0,
        { hash: ipHash, since: since },
      )
      if (rows && rows.length > 0) event = rows[0]
    } catch (err) {
      event = null
    }
    const rawMax = String($os.getenv('FEEDBACK_MAX_PER_IP') || '').trim()
    const parsedMax = /^[0-9]+$/.test(rawMax) ? Number(rawMax) : NaN
    const maxPerIp = isFinite(parsedMax) && parsedMax >= 1 && parsedMax <= 1000 ? parsedMax : 20
    const count = event ? Number(event.get('count') || 0) : 0
    if (count >= maxPerIp) {
      throw new ApiError(429, 'Zbyt wiele zgłoszeń. Spróbuj ponownie później.')
    }
    if (event) {
      // Okno liczymy od pierwszego zgłoszenia; nie przesuwamy go każdym żądaniem.
      event.set('count', count + 1)
      $app.save(event)
    } else {
      const created = new Record($app.findCollectionByNameOrId('security_events'), {
        type: 'rate_limit',
        ip_hash: ipHash,
        count: 1,
        window_seconds: 3600,
        occurred_at: new Date().toISOString(),
        details: 'limit zgloszen feedback',
      })
      $app.save(created)
    }
  } catch (limitErr) {
    if (limitErr && String(limitErr.message || '').indexOf('Zbyt wiele') >= 0) throw limitErr
    console.log('feedback rate limit unavailable')
  }

  let source = ''
  try {
    source = String(e.record.get('source') || '')
  } catch (err) {}
  if (source !== 'anonymous_survey') {
    e.next()
    return
  }

  let auth = e.auth || null
  if (!auth) {
    try {
      const info = e.requestInfo()
      auth = (info && info.auth) || null
    } catch (err) {
      auth = null
    }
  }
  if (!auth) {
    throw new ApiError(401, 'Zaloguj się, aby dodać opinię.')
  }

  let enabled = false
  try {
    const rows = $app.findRecordsByFilter('feedback_settings', 'anonymous_enabled = true', '', 1, 0)
    enabled = rows && rows.length > 0
  } catch (err) {
    enabled = false
  }
  if (!enabled) {
    throw new ApiError(403, 'Anonimowa opinia jest wyłączona.')
  }
  e.next()
}, 'feedback')
