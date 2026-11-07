// R-08: wbudowany limiter żądań PocketBase (per IP) dla OTP.
// Limiter jest domyślnie WYŁĄCZONY w czystej bazie - migracja 1751000500
// włącza go i ustawia progi, a ten hook utrwala je przy starcie (idempotentnie):
//   *:requestOTP  20 żądań / 3600 s (PB_RATE_OTP_PER_HOUR)
//   *:authWithOTP 30 żądań / 3600 s (PB_RATE_AUTH_OTP_PER_HOUR)
// Realną ochroną przed spamem pozostają limity per e-mail (B-08) w
// onRecordRequestOTPRequest.pb.js. Zmiana progu = nowa migracja, nie panel.
// UWAGA JSVM: wszystko definiujemy wewnątrz handlera; e.next() NA POCZĄTKU,
// bo DAO przed e.next() w onBootstrap panikuje.
onBootstrap((e) => {
  e.next()
  try {
    const intEnv = (name, fallback) => {
      const raw = String($os.getenv(name) || '').trim()
      const value = parseInt(raw, 10)
      return isNaN(value) || value < 1 ? fallback : value
    }
    const perRequest = intEnv('PB_RATE_OTP_PER_HOUR', 20)
    // Zgodność wstecz z B-02: gdy ustawiono tylko PB_RATE_OTP_PER_HOUR,
    // oba endpointy dostają ten sam próg. Domyślnie auth ma 30/h.
    const rawAuth = String($os.getenv('PB_RATE_AUTH_OTP_PER_HOUR') || '').trim()
    const rawRequest = String($os.getenv('PB_RATE_OTP_PER_HOUR') || '').trim()
    const perAuth = rawAuth ? intEnv('PB_RATE_AUTH_OTP_PER_HOUR', 30) : rawRequest ? perRequest : 30
    const st = $app.settings()
    const rl = st.rateLimits || {}
    // Wyłącznie środowiska testowe: pozwala sprawdzić limit prób kodu OTP
    // bez czekania na okno limitera per IP. Flaga działa tylko z APP_ENV
    // z allowlisty (S-12) — poza nią jest ignorowana z głośnym logiem,
    // żeby nikt nie wyłączył limitera w produkcji.
    const bypassLib = require(__hooks + '/lib/rate-limit-env.js')
    const bypassFlag = String($os.getenv('PB_RATE_LIMITS_DISABLED') || '')
    if (bypassLib.isRateLimitBypassAllowed($os.getenv('APP_ENV'), bypassFlag)) {
      if (rl.enabled === true) {
        st.rateLimits = { enabled: false, rules: rl.rules || [], excludedIPs: rl.excludedIPs || [] }
        $app.save(st)
      }
      console.log('HOOKLOAD settings.pb.js rateLimits IP wyłączone (środowisko testowe)')
      return
    }
    if (bypassFlag.trim() === '1') {
      console.log(
        'HOOKLOAD settings.pb.js IGNORUJĘ PB_RATE_LIMITS_DISABLED=1 poza allowlistą APP_ENV (development/local/test)',
      )
    }
    const current = rl.rules || []
    const plain = []
    for (let i = 0; i < current.length; i++) {
      const r = current[i] || {}
      plain.push({
        label: String(r.label || ''),
        audience: String(r.audience || ''),
        duration: Number(r.duration) || 0,
        maxRequests: Number(r.maxRequests) || 0,
      })
    }
    const upsert = (label, maxRequests) => {
      let found = null
      for (let i = 0; i < plain.length; i++) {
        if (plain[i].label === label) found = plain[i]
      }
      if (!found) {
        plain.push({ label: label, audience: '', duration: 3600, maxRequests: maxRequests })
        return true
      }
      let touched = false
      if (found.maxRequests !== maxRequests) {
        found.maxRequests = maxRequests
        touched = true
      }
      if (found.duration !== 3600) {
        found.duration = 3600
        touched = true
      }
      return touched
    }
    let changed = rl.enabled !== true
    if (upsert('*:requestOTP', perRequest)) changed = true
    if (upsert('*:authWithOTP', perAuth)) changed = true
    if (changed) {
      st.rateLimits = { enabled: true, rules: plain, excludedIPs: rl.excludedIPs || [] }
      $app.save(st)
    }
    console.log(
      'HOOKLOAD settings.pb.js rateLimits: requestOTP ' +
        perRequest +
        '/h, authWithOTP ' +
        perAuth +
        '/h (IP)',
    )
  } catch (err) {
    console.log('rateLimits konfiguracja nieudana - limiter IP nieaktywny')
  }
})
