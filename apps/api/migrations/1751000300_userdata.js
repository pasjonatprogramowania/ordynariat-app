// Migracja: kolekcje uzytkownika `user_points`, `favorites`, `push_subscriptions`,
// `access_logs`, `email_messages`.
// Pola zgodne z docs/architecture/model-danych.md rozdz. 3.10-3.13.
// Reguly dostepu ustawia migracja 1751000400 - tutaj sa celowo zamkniete (null).
//
// ZAKAZ: w `email_messages` nie ma zadnego pola z kodem OTP ani jego identyfikatorem.
// Kody trzyma wbudowana kolekcja systemowa `_otps` (model danych § 3.13).
//
// PocketBase 0.40.5 NIE dodaje sam kolumn `created`/`updated` do kolekcji
// tworzonych migracja (robi to panel admina) - bez tego nie ma kolumny `created`,
// a indeksy `idx_access_logs_created` i `idx_email_messages_to_created` nie da sie
// utworzyc. To sa wlasne pola dat PocketBase (`autodate`).
const withTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}
migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')

    // --- user_points ------------------------------------------------------
    const userPoints = new Collection({
      type: 'base',
      name: 'user_points',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    userPoints.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    userPoints.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    userPoints.fields.add(new TextField({ name: 'name', required: true, max: 160 }))
    userPoints.fields.add(new NumberField({ name: 'lat', required: true }))
    userPoints.fields.add(new NumberField({ name: 'lng', required: true }))
    userPoints.fields.add(new TextField({ name: 'note', required: false, max: 500 }))
    userPoints.indexes = [
      'CREATE INDEX `idx_user_points_user` ON `user_points` (`user`)',
      'CREATE INDEX `idx_user_points_pilgrimage` ON `user_points` (`pilgrimage`)',
    ]
    withTimestamps(userPoints)
    app.save(userPoints)

    // --- favorites --------------------------------------------------------
    // Jedna kolekcja polimorficzna zamiast trzech (model danych § 3.11).
    // Brak wiezu klucza obcego - integralnosc pilnuje walidacja aplikacji.
    const favorites = new Collection({
      type: 'base',
      name: 'favorites',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    favorites.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    favorites.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    favorites.fields.add(
      new SelectField({
        name: 'item_type',
        required: true,
        maxSelect: 1,
        values: ['song', 'prayer'],
      }),
    )
    favorites.fields.add(new TextField({ name: 'item_id', required: true, max: 15 }))
    favorites.indexes = [
      'CREATE UNIQUE INDEX `idx_favorites_unique` ON `favorites` (`user`, `pilgrimage`, `item_type`, `item_id`)',
    ]
    withTimestamps(favorites)
    app.save(favorites)

    // --- push_subscriptions -----------------------------------------------
    const pushSubscriptions = new Collection({
      type: 'base',
      name: 'push_subscriptions',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    pushSubscriptions.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    pushSubscriptions.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    pushSubscriptions.fields.add(new TextField({ name: 'endpoint', required: true, max: 500 }))
    pushSubscriptions.fields.add(new TextField({ name: 'p256dh', required: true, max: 200 }))
    pushSubscriptions.fields.add(new TextField({ name: 'auth', required: true, max: 200 }))
    pushSubscriptions.fields.add(new TextField({ name: 'user_agent', required: false, max: 300 }))
    pushSubscriptions.indexes = [
      'CREATE UNIQUE INDEX `idx_push_subscriptions_endpoint` ON `push_subscriptions` (`endpoint`)',
      'CREATE INDEX `idx_push_subscriptions_pilgrimage` ON `push_subscriptions` (`pilgrimage`)',
    ]
    withTimestamps(pushSubscriptions)
    app.save(pushSubscriptions)

    // --- access_logs ------------------------------------------------------
    const accessLogs = new Collection({
      type: 'base',
      name: 'access_logs',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    accessLogs.fields.add(
      new RelationField({
        name: 'user',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    accessLogs.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    accessLogs.fields.add(
      new SelectField({
        name: 'action',
        required: true,
        maxSelect: 1,
        values: ['list_participants', 'view_participant', 'export_participants', 'delete_data'],
      }),
    )
    accessLogs.fields.add(new NumberField({ name: 'record_count', required: false }))
    // `created` jest prowadzone automatycznie przez PocketBase.
    accessLogs.indexes = [
      'CREATE INDEX `idx_access_logs_created` ON `access_logs` (`created`)',
      'CREATE INDEX `idx_access_logs_pilgrimage` ON `access_logs` (`pilgrimage`)',
    ]
    withTimestamps(accessLogs)
    app.save(accessLogs)

    // --- email_messages ---------------------------------------------------
    const emailMessages = new Collection({
      type: 'base',
      name: 'email_messages',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    emailMessages.fields.add(new EmailField({ name: 'to', required: false }))
    emailMessages.fields.add(new TextField({ name: 'template', required: false, max: 64 }))
    emailMessages.fields.add(
      new SelectField({
        name: 'status',
        required: false,
        maxSelect: 1,
        values: ['queued', 'sent', 'failed'],
      }),
    )
    emailMessages.fields.add(new TextField({ name: 'error', required: false, max: 500 }))
    emailMessages.fields.add(new NumberField({ name: 'attempts', required: false }))
    emailMessages.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    emailMessages.indexes = [
      'CREATE INDEX `idx_email_messages_to_created` ON `email_messages` (`to`, `created`)',
      'CREATE INDEX `idx_email_messages_pilgrimage` ON `email_messages` (`pilgrimage`)',
    ]
    withTimestamps(emailMessages)
    app.save(emailMessages)
  },
  (app) => {
    for (const name of ['email_messages', 'access_logs', 'push_subscriptions', 'favorites', 'user_points']) {
      const collection = app.findCollectionByNameOrId(name)
      app.delete(collection)
    }
  },
)
