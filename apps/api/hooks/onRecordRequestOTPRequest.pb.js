// B-07: samodzielna rejestracja przy pierwszym żądaniu kodu.
// B-08: limity wysyłki (1 kod / 60 s, 60 kodów / godzinę na adres — ADR-0056).
// Jeden plik, jeden łańcuch: rejestracja → limity → wiersz licznika → e.next().
// (Rozdzielenie na dwa pliki groziłoby odwrotną kolejnością hooków;
// epik B-08 krok 6 dopuszcza połączenie.)
//
// UWAGA JSVM: deklaracje z poziomu pliku NIE są widoczne wewnątrz
// callbacków hooków — helpery definiujemy wewnątrz każdego handlera.
// Nie przenosić na górę pliku. Stan widoczny między żądaniami trzymamy
// w $app.store() albo w bazie, nigdy w globalThis: każdy runtime z puli
// JSVM ma własny globalThis (#655).
console.log('HOOKLOAD onRecordRequestOTPRequest.pb.js')

onRecordRequestOTPRequest((e) => {
  // --- helpers lokalne (muszą być tutaj, nie na górze pliku) ---
  const maskEmail = (addr) => {
    if (!addr || addr.indexOf('@') < 0) return '???'
    const parts = addr.split('@')
    return parts[0].charAt(0) + '***@' + parts[1]
  }
  const normEmail = (raw) => {
    const s = raw === null || raw === undefined ? '' : String(raw)
    return s.trim().toLowerCase()
  }
  const cooldownSeconds = () => {
    const v = parseInt(($os.getenv('OTP_COOLDOWN_SECONDS') || '60').trim(), 10)
    return isNaN(v) || v < 0 ? 60 : v
  }
  const maxPerHour = () => {
    const v = parseInt(($os.getenv('OTP_MAX_PER_HOUR') || '60').trim(), 10)
    return isNaN(v) || v < 1 ? 60 : v
  }
  // ADR-0056: użytkownik zawsze widzi, ile czekać (blokada maks. 1 minuta).
  // NIE zmieniaj progów bez nowego ADR (test otp-limits-contract.spec.ts).
  const createdMs = (rec) => new Date(String(rec.get('created')).replace(' ', 'T')).getTime()
  const waitText = (seconds) => {
    const s = Math.max(1, Math.ceil(seconds))
    return s < 90 ? s + ' s' : Math.ceil(s / 60) + ' min'
  }

  let email = ''
  try {
    // requestInfo() wołamy RAZ — body może być strumieniem jednokrotnego odczytu.
    const ri = e.requestInfo()
    const body = (ri && ri.body) || {}
    email = normEmail(body.email)
  } catch (err) {
    throw new BadRequestError('Podaj poprawny adres e-mail.')
  }
  if (!email || email.indexOf('@') < 0 || email.indexOf('.') < 0) {
    throw new BadRequestError('Podaj poprawny adres e-mail.')
  }

  // 0. Lazy-init ustawień (B-09): szablon OTP + SMTP. Nie da się tego zrobić
  // w onBootstrap (panic DAO) ani w $app.onServe (callback nie odpala się),
  // więc konfigurujemy przy pierwszym żądaniu — idempotentnie (porównanie).
  // UWAGA: otp.emailTemplate to OBIEKT {subject, body}, nie string (PB 0.40),
  // a $os.readFile zwraca TABLICĘ BAJTÓW — dekodujemy ją ręcznie do UTF-8
  // (TextDecoder nie istnieje w goja).
  const decodeUtf8 = (raw) => {
    if (typeof raw === 'string') return raw
    const bytes = []
    try {
      const n = raw.length
      for (let i = 0; i < n; i++) bytes.push(raw[i] & 0xff)
    } catch (arrErr) {
      return ''
    }
    let out = ''
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]
      if (b < 0x80) {
        out += String.fromCharCode(b)
      } else if ((b & 0xe0) === 0xc0 && i + 1 < bytes.length) {
        out += String.fromCharCode(((b & 0x1f) << 6) | (bytes[i + 1] & 0x3f))
        i++
      } else if ((b & 0xf0) === 0xe0 && i + 2 < bytes.length) {
        out += String.fromCharCode(((b & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f))
        i += 2
      } else {
        out += '?'
      }
    }
    return out
  }
  if (!globalThis.__otpSettingsDone) {
    try {
      const usersCol = $app.findCollectionByNameOrId('users')
      let template = ''
      try {
        template = decodeUtf8($os.readFile(__hooks + '/templates/otp-pl.txt'))
      } catch (readErr) {
        template = ''
      }
      if (template) {
        const current = usersCol.otp.emailTemplate || {}
        if (current.body !== template) {
          current.subject = 'Przewodnik Pielgrzyma — kod potwierdzający'
          current.body = template
          usersCol.otp.emailTemplate = current
          $app.save(usersCol)
        }
      }
      const smtpSettings = require(__hooks + '/lib/smtpSettings.js')
      const desired = smtpSettings.resolveSmtpEnv((name) => $os.getenv(name))
      if (!desired.host) {
        console.log('SMTP nie skonfigurowane — kody OTP nie będą wysyłane')
      } else {
        // #660: ostrzeżenia i informacje o konfiguracji SMTP wypisujemy raz na
        // proces startu ($app.store() jest wspólny dla runtime'ów JSVM), bez
        // podawania jakichkolwiek wartości sekretów.
        const logOnce = (text) => {
          const store = $app.store()
          const key = 'smtpLog:' + text
          if (store.get(key)) return
          console.log(text)
          store.set(key, '1')
        }
        const warnings = smtpSettings.smtpWarnings(desired)
        for (let i = 0; i < warnings.length; i++) logOnce(warnings[i])
        const st = $app.settings()
        const senderName = $os.getenv('MAIL_FROM_NAME') || 'Przewodnik Pielgrzyma'
        const senderAddress = $os.getenv('MAIL_FROM') || 'noreply@example.com'
        let changed = false
        if (st.meta.senderName !== senderName) {
          st.meta.senderName = senderName
          changed = true
        }
        if (st.meta.senderAddress !== senderAddress) {
          st.meta.senderAddress = senderAddress
          changed = true
        }
        if (smtpSettings.applySmtpSettings(st.smtp, desired)) changed = true
        if (changed) $app.save(st)
        if (desired.username && !desired.password) {
          logOnce(
            st.smtp.password
              ? 'SMTP_PASSWORD jest puste — używam hasła SMTP zapisanego w panelu'
              : 'SMTP_PASSWORD jest puste i nie ma zapisanego hasła — kody OTP nie wyjdą',
          )
        }
      }
      globalThis.__otpSettingsDone = true
    } catch (err) {
      console.log('OTP settings lazy-init nieudany')
    }
  }

  // 1. Rejestracja (B-07): konto powstaje ZANIM handler sprawdzi rekord.
  //    Limit (krok 2) nie może jej blokować — nowe konto musi powstać nawet
  //    wtedy, gdy samo żądanie kodu zostanie odrzucone.
  const nowMs = Date.now()
  let collection = null
  try {
    collection = $app.findCollectionByNameOrId('users')
  } catch (err) {
    throw new BadRequestError('Logowanie jest chwilowo niedostępne.')
  }
  let existing = null
  try {
    existing = $app.findAuthRecordByEmail('users', email)
  } catch (err) {
    existing = null // brak rekordu to nie błąd
  }
  if (!existing) {
    // #965: zastane konto może mieć w bazie wielkie litery. Kod dostaje ono,
    // a nie nowe, puste konto. Przy kilku takich kontach nie zgadujemy.
    const rows = $app.findRecordsByFilter('users', 'email:lower = {:email}', '', 2, 0, { email: email })
    if (rows && rows.length === 1) {
      existing = rows[0]
    }
  }
  // PB szuka po surowym adresie z żądania; przy innej wielkości liter nie
  // znajduje rekordu i nie wysyła kodu (#965).
  if (existing && !e.record) e.record = existing
  if (!existing) {
    try {
      const record = new Record(collection, {
        email: email,
        // Rekord OTP nie ma hasła używalnego do logowania (passwordAuth wyłączone
        // w B-02); losowa wartość spełnia wymóg niepustego hasła w kolekcji auth.
        password: $security.randomString(40),
        role: 'user',
        // Konto OTP startuje bez danych profilu i bez zgód: publiczna
        // rejestracja jest zamknięta, a te pola mogą pochodzić tylko od
        // użytkownika po zalogowaniu (S-02).
        name: '',
        phone: '',
        consent_marketing: false,
        // ADR-0046: panel Użytkownicy i Uczestnicy identyfikują konto po
        // e-mailu; widoczność ograniczają reguły list/view.
        emailVisibility: true,
        verified: true,
      })
      $app.save(record)
      // Podmieniamy rekord w zdarzeniu, żeby handler PB nie szukał go
      // po surowym (nieznormalizowanym) adresie — wyszukiwanie PB jest
      // case-sensitive, a konto zakładamy zawsze małymi literami (B-07).
      try {
        e.record = record
      } catch (assignErr) {
        // zdarzenie read-only — handler sam znajdzie po dokładnym adresie
      }
    } catch (err) {
      console.log(
        'OTP rejestracja nieudana dla ' + maskEmail(email) + ': ' + (err && err.message ? err.message : err),
      )
      // Wyścig dwóch równoległych żądań: baza (unikalny e-mail) rozstrzyga.
      try {
        existing = $app.findAuthRecordByEmail('users', email)
      } catch (retryErr) {
        throw new BadRequestError('Logowanie jest chwilowo niedostępne.')
      }
      if (!existing) throw new BadRequestError('Logowanie jest chwilowo niedostępne.')
    }
  }
  // Istniejącego rekordu nie dotykamy (rola admin musi przetrwać).

  // 2. Limity (B-08): licznikiem są wiersze email_messages (template otp).
  //    Porównanie dat robi baza (kolumna created, UTC) — format daty MUSI mieć
  //    spację zamiast 'T' (tak zapisuje PB), inaczej porównanie leksykalne kłamie.
  //    #289: sprawdzenie i zapis licznika (krok 3) idą w JEDNEJ transakcji.
  //    Transakcje PocketBase używają jednego połączenia zapisu, więc równoległe
  //    żądania wykonują ten blok po kolei i każde widzi wiersze poprzednich
  //    (bez tego N równoległych żądań widziało „brak wysyłki” i przechodziło).
  const pbDate = (ms) => new Date(ms).toISOString().replace('T', ' ')
  const since60 = pbDate(nowMs - cooldownSeconds() * 1000)
  const sinceHour = pbDate(nowMs - 3600 * 1000)
  let hourly = []
  let blockedMessage = ''
  try {
    $app.runInTransaction((txApp) => {
      let recent = []
      try {
        recent = txApp.findRecordsByFilter(
          'email_messages',
          "to = {:email} && created > {:since} && template = 'otp'",
          '-created',
          1,
          0,
          { email: email, since: since60 },
        )
      } catch (err) {
        recent = []
      }
      if (recent && recent.length > 0) {
        const leftSec = cooldownSeconds() - (nowMs - createdMs(recent[0])) / 1000
        blockedMessage =
          'Odczekaj ' +
          waitText(leftSec) +
          ' i poproś o nowy kod. Możesz też użyć kodu z poprzedniej wiadomości.'
        return
      }
      try {
        hourly = txApp.findRecordsByFilter(
          'email_messages',
          "to = {:email} && created > {:since} && template = 'otp'",
          'created',
          maxPerHour() + 1,
          0,
          { email: email, since: sinceHour },
        )
      } catch (err) {
        hourly = []
      }
      if (hourly && hourly.length >= maxPerHour()) {
        const freeAt = createdMs(hourly[hourly.length - maxPerHour()]) + 3600 * 1000
        blockedMessage = 'Odczekaj ' + waitText((freeAt - nowMs) / 1000) + ' i poproś o nowy kod.'
        return
      }

      // 3. Wiersz licznika PRZED wysyłką (liczy się nawet awaria SMTP).
      const counter = new Record(txApp.findCollectionByNameOrId('email_messages'), {
        to: email,
        template: 'otp',
        status: 'queued',
        attempts: 0,
      })
      txApp.save(counter)
    })
  } catch (err) {
    // Brak wiersza nie blokuje logowania; limit zadziała przy kolejnym żądaniu.
    console.log('OTP counter zapis nieudany dla ' + maskEmail(email))
  }
  if (blockedMessage) throw new ApiError(429, blockedMessage)

  // 3b. Monitoring nadużycia (R-08): 15 żądań kodu dla jednego adresu w godzinie
  // to sygnał nadużycia. Zdarzenie nie zawiera kodu ani pełnego adresu (R-05).
  const requestCount = (hourly ? hourly.length : 0) + 1
  // Próg musi być osiągalny przy domyślnym limicie 5/h; wcześniej 15 nigdy
  // nie występowało, bo szóste żądanie było już blokowane.
  const abuseThreshold = (() => {
    const raw = parseInt($os.getenv('OTP_ABUSE_THRESHOLD') || '', 10)
    return isNaN(raw) || raw < 1 ? Math.min(5, maxPerHour()) : raw
  })()
  if (requestCount >= abuseThreshold) {
    try {
      let ip = ''
      try {
        ip = typeof e.realIP === 'function' ? String(e.realIP()) : String(e.realIP || '')
      } catch (ipErr) {
        ip = ''
      }
      const pepper =
        String($os.getenv('CONSENT_IP_PEPPER') || '').trim() ||
        String($os.getenv('OTP_IP_SALT') || '').trim() ||
        'ordynariat-dev-pepper'
      const hash = $security.sha256(ip + ':' + pepper)
      const emailHash = $security.sha256(email + ':' + pepper)
      const masked = maskEmail(email)
      let event = null
      try {
        const rows = $app.findRecordsByFilter(
          'security_events',
          'type = {:type} && email_hash = {:ehash} && occurred_at > {:since}',
          '-occurred_at',
          1,
          0,
          { type: 'otp_abuse', ehash: emailHash, since: sinceHour },
        )
        if (rows && rows.length > 0) event = rows[0]
      } catch (findErr) {
        event = null
      }
      if (event) {
        event.set('count', requestCount)
        event.set('occurred_at', new Date().toISOString())
        $app.save(event)
      } else {
        const created = new Record($app.findCollectionByNameOrId('security_events'), {
          type: 'otp_abuse',
          email_masked: masked,
          email_hash: emailHash,
          ip_hash: hash,
          count: requestCount,
          window_seconds: 3600,
          occurred_at: new Date().toISOString(),
          details: 'limit żądań OTP na adres',
        })
        $app.save(created)
      }
    } catch (eventErr) {
      console.log('OTP abuse event zapis nieudany')
    }
  }

  e.next()
})

// B-07 krok 5, S-01: endpoint testowy — allowlista środowisk deweloperskich
// ORAZ jawna flaga OTP_TEST_ENDPOINT_ENABLED=true. Poza nimi (w tym production,
// brak APP_ENV albo brak flagi) route nie jest rejestrowany, więc odpowiedź to
// 404 bez śladu istnienia.
const otpTestEndpoint = require(__hooks + '/lib/otp-test-endpoint.js')
if (
  otpTestEndpoint.isOtpTestEndpointEnabled($os.getenv('APP_ENV'), $os.getenv('OTP_TEST_ENDPOINT_ENABLED'))
) {
  routerAdd('GET', '/api/ordynariat/test/last-otp', (e) => {
    // Druga bramka w handlerze: nawet gdyby route powstał, poza allowlistą 404.
    const otpTest = require(__hooks + '/lib/otp-test-endpoint.js')
    if (!otpTest.isOtpTestEndpointEnabled($os.getenv('APP_ENV'), $os.getenv('OTP_TEST_ENDPOINT_ENABLED'))) {
      return e.noContent(404)
    }
    const normEmail = (raw) => {
      const s = raw === null || raw === undefined ? '' : String(raw)
      return s.trim().toLowerCase()
    }
    let email = ''
    try {
      const ri = e.requestInfo()
      email = normEmail(ri && ri.query ? ri.query.email : '')
    } catch (err) {
      return e.noContent(404)
    }
    // #655: skrzynka w $app.store() — wspólna dla wszystkich runtime'ów JSVM
    // (globalThis jest osobny w każdym runtime z puli, więc gubił kody).
    const raw = email ? $app.store().get('otpTestMailbox:' + email) : null
    if (!raw) return e.noContent(404)
    const entry = JSON.parse(String(raw))
    return e.json(200, { code: entry.code, otpId: entry.otpId })
  })
}

// B-09 (część): zapamiętanie kodu z wysyłki + aktualizacja wiersza licznika.
// Kolejność celowa: kod zapamiętujemy PRZED e.next() (z treści wiadomości),
// a status wiersza ustalamy PO e.next() na podstawie _otps.sentTo
// (PB wpisuje adresata tylko po udanej wysyłce). Dzięki temu awaria
// transportu daje status failed, a nie sent.
onMailerRecordOTPSend((e) => {
  const maskEmail = (addr) => {
    if (!addr || addr.indexOf('@') < 0) return '???'
    const parts = addr.split('@')
    return parts[0].charAt(0) + '***@' + parts[1]
  }
  const normEmail = (raw) => {
    const s = raw === null || raw === undefined ? '' : String(raw)
    return s.trim().toLowerCase()
  }
  const markRow = (to, ok) => {
    try {
      const rows = $app.findRecordsByFilter(
        'email_messages',
        "to = {:email} && template = 'otp' && status = 'queued'",
        '-created',
        1,
        0,
        { email: to },
      )
      if (rows && rows.length > 0) {
        rows[0].set('status', ok ? 'sent' : 'failed')
        rows[0].set('attempts', (rows[0].get('attempts') || 0) + 1)
        // error bez danych osobowych i bez kodu: przyczyna ogólna.
        if (!ok) rows[0].set('error', 'dostawca odrzucił wiadomość')
        $app.save(rows[0])
      }
    } catch (rowErr) {
      console.log('OTP counter aktualizacja nieudana dla ' + maskEmail(to))
    }
  }
  let to = ''
  let otpId = null
  try {
    try {
      if (e.message && e.message.to && e.message.to.length > 0) to = normEmail(e.message.to[0].address)
    } catch (addrErr) {
      to = ''
    }
    let text = ''
    try {
      // Treść renderowana: text, awaryjnie html (obie po podstawieniu {OTP}).
      const msgText = (e.message && (e.message.text || e.message.html)) || ''
      text = '' + msgText
    } catch (textErr) {
      text = ''
    }
    // PB 0.40: id i kod OTP są w e.meta (e.record to rekord users, nie _otps).
    // Z treści maila kod bierzemy tylko awaryjnie.
    let code = null
    try {
      if (e.meta) {
        if (e.meta.otpId) otpId = '' + e.meta.otpId
        if (e.meta.password) code = '' + e.meta.password
      }
    } catch (metaErr) {
      otpId = null
    }
    if (!code) {
      try {
        const m = text.match(/(\d{6})/)
        if (m) code = m[1]
      } catch (matchErr) {
        code = null
      }
    }
    // Kod trzymamy w pamięci tylko tam, gdzie endpoint testowy istnieje;
    // produkcja i brak APP_ENV nie zostawiają kodu w procesie.
    // #655: $app.store() zamiast globalThis — hook wysyłki i trasa last-otp
    // mogą działać w różnych runtime'ach JSVM z puli.
    if (to && code) {
      const otpTest = require(__hooks + '/lib/otp-test-endpoint.js')
      if (otpTest.isOtpTestEndpointEnabled($os.getenv('APP_ENV'), $os.getenv('OTP_TEST_ENDPOINT_ENABLED'))) {
        $app.store().set('otpTestMailbox:' + to, JSON.stringify({ code: code, otpId: otpId }))
      }
    }
  } catch (err) {
    // Mailbox nigdy nie blokuje wysyłki.
    console.log('OTP mailbox zapamiętanie nieudane')
  }
  let sendOk = false
  try {
    e.next()
    // Sukces transportu = brak wyjątku. Odczyt _otps.sentTo zaraz po e.next()
    // bywa pusty (PB zapisuje adresata w osobnym kroku), co fałszywie
    // oznaczało udane wysyłki jako failed.
    sendOk = true
  } catch (nextErr) {
    sendOk = false
  }
  if (to) markRow(to, sendOk)
})
