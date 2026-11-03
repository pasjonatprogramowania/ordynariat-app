// Konta demo — logowanie bez wysyłki e-maila, WYŁĄCZNIE development.
// Route powstaje tylko w środowiskach z allowlisty (development/local/test);
// poza nią odpowiedź to 404 bez śladu istnienia endpointu.
// Przed wdrożeniem produkcyjnym USUŃ ten plik i VITE_DEMO_ACCOUNTS.
console.log('HOOKLOAD demoLogin.pb.js')

const demoOtpTestEndpoint = require(__hooks + '/lib/otp-test-endpoint.js')

if (demoOtpTestEndpoint.isOtpTestEndpointEnabled($os.getenv('APP_ENV'))) {
  routerAdd('POST', '/api/ordynariat/demo-login', (e) => {
    // JSVM: deklaracje z poziomu pliku nie są widoczne w callbacku — wymagamy
    // helperów lokalnie (ten sam wzorzec co w onRecordRequestOTPRequest.pb.js).
    const demo = require(__hooks + '/lib/demo-accounts.js')
    const guard = require(__hooks + '/lib/otp-test-endpoint.js')

    // Druga bramka: nawet gdyby route powstał, poza allowlistą 404.
    if (!guard.isOtpTestEndpointEnabled($os.getenv('APP_ENV'))) return e.noContent(404)

    let email = ''
    let code = ''
    try {
      // requestInfo() wołamy RAZ — body może być strumieniem jednokrotnego odczytu.
      const info = e.requestInfo()
      const body = (info && info.body) || {}
      email = demo.normalizeEmail(body.email)
      code = body.code
    } catch (err) {
      return e.json(400, { message: 'Podaj adres e-mail i kod demo.' })
    }
    if (!demo.isDemoEmail(email) || !demo.isDemoCode(code)) {
      return e.json(400, { message: 'Nieprawidłowe konto lub kod demo.' })
    }

    const role = demo.roleForDemoEmail(email)
    const isSuperadmin = email === 'demo@admin.pl'
    // Konto demo pielgrzyma widzi wszystkie opublikowane pielgrzymki (ADR-0029).
    const demoAllPilgrimages = email === 'demo@user.pl'
    let record = null
    try {
      record = $app.findAuthRecordByEmail('users', email)
    } catch (err) {
      record = null // brak rekordu to nie błąd
    }

    if (!record) {
      try {
        record = new Record($app.findCollectionByNameOrId('users'), {
          email: email,
          // Hasło jest losowe i nieużywane — logowanie odbywa się wyłącznie
          // przez token demo. Wymóg niepustego hasła w kolekcji auth.
          password: 'demo-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e12).toString(36),
          role: role,
          is_superadmin: isSuperadmin,
          demo_all_pilgrimages: demoAllPilgrimages,
          assigned_pilgrimage: '',
          consent_marketing: false,
          verified: true,
        })
        $app.save(record)
      } catch (err) {
        console.log('Demo login: utworzenie konta nieudane')
        return e.json(500, { message: 'Nie udało się przygotować konta demo.' })
      }
    } else if (
      record.get('role') !== role ||
      Boolean(record.get('is_superadmin')) !== isSuperadmin ||
      Boolean(record.get('demo_all_pilgrimages')) !== demoAllPilgrimages
    ) {
      // Istniejace konto demo dostaje role i flagi zgodne z adresem.
      try {
        record.set('role', role)
        record.set('is_superadmin', isSuperadmin)
        record.set('demo_all_pilgrimages', demoAllPilgrimages)
        if (!record.get('assigned_pilgrimage')) record.set('assigned_pilgrimage', '')
        $app.save(record)
      } catch (err) {
        console.log('Demo login: aktualizacja roli nieudana')
      }
    }

    // Bez kodu i tokenu w logach — odpowiedź zawiera je tylko klientowi.
    // Standardowa odpowiedź auth zwraca e-mail mimo ukrycia go w publicznym
    // eksporcie rekordu; `e.json({ record })` zwracałoby puste `email`.
    return $apis.recordAuthResponse(e, record, 'otp', { demo: true })
  })
}
