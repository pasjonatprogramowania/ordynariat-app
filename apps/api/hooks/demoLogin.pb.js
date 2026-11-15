// Konta demo — logowanie bez wysyłki e-maila, WYŁĄCZNIE development.
// Route powstaje tylko w środowiskach z allowlisty (development/local/test);
// poza nią odpowiedź to 404 bez śladu istnienia endpointu.
// Przed wdrożeniem produkcyjnym USUŃ ten plik i VITE_DEMO_ACCOUNTS.
console.log('HOOKLOAD demoLogin.pb.js')

const demoOtpTestEndpoint = require(__hooks + '/lib/otp-test-endpoint.js')

// Endpoint demo wymaga JEDNOCZEŚNIE środowiska z allowlisty, jawnej zgody
// operatora (DEMO_LOGIN_ENABLED) i flagi testowych endpointów OTP (S-01).
const demoEnabled = () =>
  demoOtpTestEndpoint.isOtpTestEndpointEnabled(
    $os.getenv('APP_ENV'),
    $os.getenv('OTP_TEST_ENDPOINT_ENABLED'),
  ) &&
  String($os.getenv('DEMO_LOGIN_ENABLED') || 'false')
    .trim()
    .toLowerCase() === 'true'

if (demoEnabled()) {
  routerAdd('POST', '/api/ordynariat/demo-login', (e) => {
    // JSVM: deklaracje z poziomu pliku nie są widoczne w callbacku — wymagamy
    // helperów lokalnie (ten sam wzorzec co w onRecordRequestOTPRequest.pb.js).
    const demo = require(__hooks + '/lib/demo-accounts.js')

    // JSVM: `demoEnabled` z poziomu pliku nie jest widoczne w callbacku -
    // definiujemy bramkę lokalnie (ten sam wzorzec co w pozostałych hookach).
    const enabled = () => {
      const testEndpoint = require(__hooks + '/lib/otp-test-endpoint.js')
      return (
        testEndpoint.isOtpTestEndpointEnabled(
          $os.getenv('APP_ENV'),
          $os.getenv('OTP_TEST_ENDPOINT_ENABLED'),
        ) &&
        String($os.getenv('DEMO_LOGIN_ENABLED') || 'false')
          .trim()
          .toLowerCase() === 'true'
      )
    }

    // Druga bramka: nawet gdyby route powstał, poza allowlistą 404.
    if (!enabled()) return e.noContent(404)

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
    // Opiekun demo musi miec przypisana grupe i pielgrzymke - bez nich reguly
    // dostepu nie pokaza mu zadnych danych. Bierzemy pierwsza opublikowana
    // pielgrzymke i jej pierwsza grupe, wiec dziala na kazdej seedowanej bazie.
    const guardianScope = (() => {
      if (email !== 'demo@opiekun.pl') return null
      try {
        let pilgrimage = null
        try {
          pilgrimage = $app.findFirstRecordByFilter('pilgrimages', 'status = "published"')
        } catch (err) {
          pilgrimage = null
        }
        if (!pilgrimage) return null
        const groups = $app.findRecordsByFilter(
          'groups',
          'pilgrimage = "' + pilgrimage.id + '"',
          'sort_order,created',
          1,
          0,
        )
        if (!groups.length) return null
        return { group: groups[0].id, pilgrimage: pilgrimage.id }
      } catch (err) {
        return null
      }
    })()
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
          assigned_pilgrimage: guardianScope ? guardianScope.pilgrimage : '',
          guardian_group: guardianScope ? guardianScope.group : '',
          consent_marketing: false,
          // ADR-0046: e-mail widoczny w panelach dla uprawnionych reguł.
          emailVisibility: true,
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

    // Konto opiekuna moglo powstac wczesniej bez grupy - uzupelniamy przy logowaniu.
    if (
      guardianScope &&
      (String(record.get('guardian_group') || '') !== guardianScope.group ||
        String(record.get('assigned_pilgrimage') || '') !== guardianScope.pilgrimage)
    ) {
      try {
        record.set('guardian_group', guardianScope.group)
        record.set('assigned_pilgrimage', guardianScope.pilgrimage)
        $app.save(record)
      } catch (err) {
        console.log('Demo login: przypisanie grupy opiekuna nieudane')
      }
    }

    // Bez kodu i tokenu w logach — odpowiedź zawiera je tylko klientowi.
    // Standardowa odpowiedź auth zwraca e-mail mimo ukrycia go w publicznym
    // eksporcie rekordu; `e.json({ record })` zwracałoby puste `email`.
    return $apis.recordAuthResponse(e, record, 'otp', { demo: true })
  })
}

// Produkcja nigdy nie może pozostawić kont demo z uprawnieniami. To zabezpieczenie
// działa nawet po odtworzeniu bazy deweloperskiej na serwerze produkcyjnym.
onBootstrap((e) => {
  e.next()
  try {
    const env = String($os.getenv('APP_ENV') || 'production')
      .trim()
      .toLowerCase()
    if (env !== 'production') return
    for (const email of ['demo@admin.pl', 'demo@user.pl', 'demo@opiekun.pl']) {
      let record = null
      try {
        record = $app.findAuthRecordByEmail('users', email)
      } catch (err) {
        record = null
      }
      if (!record) continue
      record.set('role', 'user')
      record.set('is_superadmin', false)
      record.set('demo_all_pilgrimages', false)
      record.set('verified', false)
      $app.save(record)
    }
    console.log('demo accounts demoted (APP_ENV=production)')
  } catch (err) {
    console.log('demo account production guard failed')
  }
})
