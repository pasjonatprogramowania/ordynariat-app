// B-02: włącznik wbudowanego limitera żądań PocketBase (per IP) dla OTP.
// Limiter jest domyślnie WYŁĄCZONY (rateLimits.enabled = false) — bez tego
// hooka żaden limit per IP nie działa. Próg: PB_RATE_OTP_PER_HOUR (domyślnie
// 40 żądań/godzinę z jednego IP — hojnie, bo pielgrzymi dzielą jedno WiFi).
// Realną ochroną przed spamem są limity per e-mail z B-08
// (onRecordRequestOTPRequest.pb.js) — tego pliku ten hook nie rusza.
// Idempotentny: zapis ustawień tylko gdy wartości się różnią (hook startuje
// przy KAŻDYM starcie kontenera). Nigdy nie rzuca — błąd konfiguracji nie
// może położyć startu API.
// UWAGA JSVM: wszystko definiujemy wewnątrz handlera (jak w innych hookach).
//
// DLACZEGO e.next() NA POCZĄTKU: dostęp do bazy przed e.next() w onBootstrap
// jest nielegalny (panikuje na poziomie Go — nil pointer w DAO, try/catch tego
// NIE łapie; por. komentarz w onRecordRequestOTPRequest.pb.js:57-58). Dopiero
// po e.next() DAO jest gotowe. onServe nie istnieje w JSVM 0.40.5, a routerUse
// odpada — globalny middleware psuł wysyłkę maili OTP (mailbox testowy 404).

onBootstrap((e) => {
  e.next()
  try {
    const raw = String($os.getenv('PB_RATE_OTP_PER_HOUR') || '40').trim()
    let perHour = parseInt(raw, 10)
    if (isNaN(perHour) || perHour < 1) perHour = 40
    const st = $app.settings()
    const rl = st.rateLimits || {}
    // Wyłącznie środowiska testowe: pozwala sprawdzić limit prób kodu OTP
    // bez czekania na okno limitera per IP. Produkcja nigdy tego nie ustawia.
    if (String($os.getenv('PB_RATE_LIMITS_DISABLED') || '') === '1') {
      if (rl.enabled === true) {
        st.rateLimits = { enabled: false, rules: rl.rules || [], excludedIPs: rl.excludedIPs || [] }
        $app.save(st)
      }
      console.log('HOOKLOAD settings.pb.js rateLimits IP wyłączone (środowisko testowe)')
      return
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
    const upsert = (label) => {
      let found = null
      for (let i = 0; i < plain.length; i++) {
        if (plain[i].label === label) found = plain[i]
      }
      if (!found) {
        plain.push({ label: label, audience: '', duration: 3600, maxRequests: perHour })
        return true
      }
      let touched = false
      if (found.maxRequests !== perHour) {
        found.maxRequests = perHour
        touched = true
      }
      if (found.duration !== 3600) {
        found.duration = 3600
        touched = true
      }
      return touched
    }
    let changed = rl.enabled !== true
    if (upsert('*:requestOTP')) changed = true
    if (upsert('*:authWithOTP')) changed = true
    if (changed) {
      st.rateLimits = { enabled: true, rules: plain, excludedIPs: rl.excludedIPs || [] }
      $app.save(st)
    }
    console.log(
      'HOOKLOAD settings.pb.js rateLimits IP włączone: *:requestOTP i *:authWithOTP po ' + perHour + '/h',
    )
  } catch (err) {
    console.log('rateLimits konfiguracja nieudana — limiter IP nieaktywny')
  }
})
