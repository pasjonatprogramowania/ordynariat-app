// Przypisanie użytkownika do jednej pielgrzymki i rola superadministratora.
//
// - `users.assigned_pilgrimage` wiąże konto z jedną pielgrzymką. Dla `role=user`
//   to pielgrzymka, do której pielgrzym został ręcznie przypisany; dla
//   `role=admin` to jedyna pielgrzymka, którą może administrować.
// - `users.is_superadmin` widzi wszystkie pielgrzymki. Docelowo jedno konto.
// - Reguły kolekcji są zaostrzone: brak przypisania = brak dostępu do treści.
//
// Migracja jest idempotentna i aktualizuje reguły także na istniejącej bazie.
const SUPER = '@request.auth.is_superadmin = true'
const AUTHED = '@request.auth.id != ""'
const ANON = '@request.auth.id = ""'
const ADMIN_OF = (field) => `(@request.auth.role = "admin" && ${field} = @request.auth.assigned_pilgrimage)`
const USER_OF = (field) => `(@request.auth.role = "user" && ${field} = @request.auth.assigned_pilgrimage)`
const ADMIN_WRITE = (field) => `${SUPER} || ${ADMIN_OF(field)}`

// Bramka publikacji utworów i modlitw (ADR-0018 po zmianie z 2026-11-01,
// migracja 1751001200). Zakres pielgrzymki dokłada `contentRules`.
const PROVENANCE_GATE = [
  'is_published = true',
  'source_name != ""',
  'source_url != ""',
  'source_accessed_at != ""',
  'verified_at != ""',
  'verified_by != ""',
].join(' && ')

const contentRules = (collection, published = 'is_published = true', adminField = 'pilgrimage') => {
  collection.listRule = `${SUPER} || ${ADMIN_OF(adminField)} || (${USER_OF(adminField)} && pilgrimage.status = "published" && ${published})`
  collection.viewRule = collection.listRule
  collection.createRule = ADMIN_WRITE(adminField)
  collection.updateRule = ADMIN_WRITE(adminField)
  collection.deleteRule = ADMIN_WRITE(adminField)
}

const rule = (collection, rules) => {
  collection.listRule = rules.list
  collection.viewRule = rules.view ?? rules.list
  collection.createRule = rules.create ?? null
  collection.updateRule = rules.update ?? null
  collection.deleteRule = rules.delete ?? null
}

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    const names = users.fields.fieldNames()

    if (names.indexOf('assigned_pilgrimage') === -1) {
      users.fields.add(
        new RelationField({
          name: 'assigned_pilgrimage',
          required: false,
          minSelect: 0,
          maxSelect: 1,
          cascadeDelete: false,
          collectionId: pilgrimages.id,
        }),
      )
    }
    if (names.indexOf('is_superadmin') === -1) {
      users.fields.add(new BoolField({ name: 'is_superadmin', required: false }))
    }
    app.save(users)

    // Demo organizatora jest kontem superadministratora (widzi wszystkie pielgrzymki).
    try {
      const demo = app.findAuthRecordByEmail('users', 'demo@admin.pl')
      if (demo && demo.get('is_superadmin') !== true) {
        demo.set('is_superadmin', true)
        demo.set('role', 'admin')
        app.save(demo)
      }
    } catch {
      // Brak konta demo na świeżej bazie - utworzy je endpoint demo.
    }

    // Użytkownicy: superadmin widzi wszystkich; admin tylko przypisanych do
    // swojej pielgrzymki oraz konta bez przypisania (do ręcznego przydziału).
    const userVisible = `${SUPER} || id = @request.auth.id || (@request.auth.role = "admin" && (assigned_pilgrimage = @request.auth.assigned_pilgrimage || assigned_pilgrimage = ""))`
    const usersCol = app.findCollectionByNameOrId('users')
    usersCol.listRule = userVisible
    usersCol.viewRule = userVisible
    usersCol.updateRule = userVisible
    usersCol.deleteRule = `${SUPER} || (@request.auth.role = "admin" && assigned_pilgrimage = @request.auth.assigned_pilgrimage)`
    app.save(usersCol)

    // Pielgrzymki: tylko własna (albo wszystkie dla superadministratora).
    const pilgrimagesCol = app.findCollectionByNameOrId('pilgrimages')
    rule(pilgrimagesCol, {
      list: `${SUPER} || id = @request.auth.assigned_pilgrimage`,
      update: `${SUPER} || (@request.auth.role = "admin" && id = @request.auth.assigned_pilgrimage)`,
      create: SUPER,
      delete: SUPER,
    })
    app.save(pilgrimagesCol)

    // Treści przypisane do pielgrzymki. Utwory i modlitwy zachowują bramkę
    // proweniencji - bez źródła i weryfikacji nie są widoczne dla pielgrzyma.
    for (const name of ['groups', 'songs', 'prayers', 'plan_days', 'map_points', 'news']) {
      const published =
        name === 'groups'
          ? 'true'
          : name === 'songs' || name === 'prayers'
            ? PROVENANCE_GATE
            : 'is_published = true'
      try {
        const collection = app.findCollectionByNameOrId(name)
        contentRules(collection, published)
        app.save(collection)
      } catch {
        // Kolekcja może nie istnieć na starszej bazie - pomijamy.
      }
    }

    try {
      const events = app.findCollectionByNameOrId('events')
      contentRules(events, 'day.is_published = true')
      app.save(events)
    } catch {
      /* kolekcja nie istnieje na starszej bazie */
    }

    // Osoby są widoczne tylko dla administratorów właściwej pielgrzymki.
    try {
      const people = app.findCollectionByNameOrId('people')
      people.listRule = `${SUPER} || ${ADMIN_OF('pilgrimage')}`
      people.viewRule = people.listRule
      people.createRule = ADMIN_WRITE('pilgrimage')
      people.updateRule = ADMIN_WRITE('pilgrimage')
      people.deleteRule = ADMIN_WRITE('pilgrimage')
      app.save(people)
    } catch {
      /* kolekcja nie istnieje na starszej bazie */
    }

    // Uczestnicy: własny rekord albo administracja właściwej pielgrzymki.
    try {
      const participants = app.findCollectionByNameOrId('participants')
      participants.listRule = `${SUPER} || (${AUTHED} && user = @request.auth.id) || ${ADMIN_OF('pilgrimage')}`
      participants.viewRule = participants.listRule
      participants.createRule = `${SUPER} || ${ADMIN_OF('pilgrimage')} || (${AUTHED} && user = @request.auth.id) || (${ANON} && user = "" && pilgrimage.status = "published" && pilgrimage.enrollment_open = true)`
      participants.updateRule = `${SUPER} || ${ADMIN_OF('pilgrimage')} || (${AUTHED} && user = @request.auth.id && status != "cancelled")`
      participants.deleteRule = `${SUPER} || ${ADMIN_OF('pilgrimage')}`
      app.save(participants)
    } catch {
      /* kolekcja nie istnieje na starszej bazie */
    }

    // Logi i kolejka maili: administrator tylko swojej pielgrzymki.
    for (const name of ['access_logs', 'email_messages']) {
      try {
        const collection = app.findCollectionByNameOrId(name)
        collection.listRule = `${SUPER} || ${ADMIN_OF('pilgrimage')}`
        collection.viewRule = collection.listRule
        collection.updateRule = null
        collection.deleteRule = null
        app.save(collection)
      } catch {
        /* kolekcja nie istnieje na starszej bazie */
      }
    }

    try {
      const imports = app.findCollectionByNameOrId('content_imports')
      imports.listRule = `${SUPER} || ${ADMIN_OF('pilgrimage')}`
      imports.viewRule = imports.listRule
      imports.createRule = null
      imports.updateRule = null
      imports.deleteRule = null
      app.save(imports)
    } catch {
      /* kolekcja nie istnieje na starszej bazie */
    }
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    for (const name of ['assigned_pilgrimage', 'is_superadmin']) {
      if (users.fields.fieldNames().indexOf(name) !== -1) users.fields.removeByName(name)
    }
    app.save(users)
    // Reguły w dół zostają konserwatywne (bez przypisań): przywracamy poprzednie
    // wartości tylko dla pól, które ta migracja dodaje; pełny rollback reguł
    // wykonuje poprzednia migracja po odtworzeniu bazy z backupu.
  },
)
