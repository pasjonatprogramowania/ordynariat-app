// Migracja: kolekcja `users` (typ auth) + konfiguracja logowania OTP.
// Kolejność migracji wynika z prefiksu znacznika czasu - każda następna ma wyższy prefiks.
// Wersja PocketBase: 0.40.5 (ADR-0011). Reguły dostępu ustawia osobna migracja 1751000400.
//
// UWAGA (0.40.5): kolekcja `users` JUŻ ISTNIEJE w czystej bazie - PocketBase zakłada ją
// przy inicjalizacji (id `_pb_users_auth_`, nazwa `users`). Nie wolno tworzyć jej przez
// `new Collection({ name: 'users' })` - to kończy się błędem
// "Collection name must be unique (case insensitive)". Dlatego pobieramy ją
// przez `app.findCollectionByNameOrId('users')` i nadpisujemy tylko to, co zmieniamy.
migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')

    // Zero haseł w systemie (ADR-0003) - logowanie wyłącznie kodem z e-maila.
    users.passwordAuth.enabled = false
    users.passwordAuth.identityFields = ['email']
    users.otp.enabled = true
    users.otp.duration = 900
    users.otp.length = 6
    users.authToken.duration = 2592000

    // Rejestracja konta jest otwarta; list/view/update/delete są zamykane w 1751000400.
    users.createRule = ''
    users.listRule = null
    users.viewRule = null
    users.updateRule = null
    users.deleteRule = null

    // Wbudowana kolekcja `users` ma już pola `id`, `password`, `tokenKey`, `email`,
    // `emailVisibility`, `verified`, `name`, `avatar`, `created`, `updated`.
    // Nie dublujemy istniejących pól - `name` jest już obecne (tekst, opcjonalne).
    const existing = users.fields.fieldNames()

    if (existing.indexOf('phone') === -1) {
      users.fields.add(new TextField({ name: 'phone', required: false, max: 40 }))
    }
    if (existing.indexOf('role') === -1) {
      users.fields.add(
        new SelectField({
          name: 'role',
          required: true,
          maxSelect: 1,
          values: ['user', 'admin'],
        }),
      )
    }
    if (existing.indexOf('consent_marketing') === -1) {
      users.fields.add(new BoolField({ name: 'consent_marketing', required: false }))
    }
    if (existing.indexOf('last_login_at') === -1) {
      users.fields.add(new DateField({ name: 'last_login_at', required: false }))
    }

    // Pole `active_pilgrimage` dochodzi w 1751000101 - kolekcja `pilgrimages` musi już istnieć.
    app.save(users)
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    // Przywrócenie stanu wbudowanej kolekcji - hasła wracają, OTP wypada.
    users.passwordAuth.enabled = true
    users.otp.enabled = false
    users.otp.duration = 180
    users.otp.length = 8
    users.authToken.duration = 432000
    users.createRule = null
    users.listRule = null
    users.viewRule = null
    users.updateRule = null
    users.deleteRule = null
    for (const name of ['phone', 'role', 'consent_marketing', 'last_login_at']) {
      if (users.fields.fieldNames().indexOf(name) !== -1) {
        users.fields.removeByName(name)
      }
    }
    app.save(users)
  },
)
