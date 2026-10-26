// Migracja C-03 (ADR-0012): powiadomienia push o zmianie planu.
// - Doklada do `push_subscriptions` pola `consent_version` i `consent_at`
//   (tylko jesli ich nie ma - kolekcja powstaje w 1751000300_userdata.js).
// - Tworzy kolejke `push_outbox` (reguly null: brak dostepu z API dla roli user;
//   zapis przez hook, odczyt przez konto techniczne workera).
//
// PocketBase 0.40.5 NIE dodaje sam kolumn `created`/`updated` do kolekcji
// tworzonych migracja - deklarujemy je jawnie przez lokalny helper
// `withTimestamps` (wzor z 1751000200_content.js).
//
// UWAGA: NumberField nie ma wartosci domyslnej na poziomie schematu -
// `attempts: 0` ustawia jawnie hook przy kazdym wstawieniu wiersza.
const withTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}
migrate(
  (app) => {
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    const events = app.findCollectionByNameOrId('events')

    // --- push_subscriptions: pola zgody ------------------------------------
    const pushSubscriptions = app.findCollectionByNameOrId('push_subscriptions')
    const subNames = pushSubscriptions.fields.fieldNames()
    if (subNames.indexOf('consent_version') === -1) {
      pushSubscriptions.fields.add(new TextField({ name: 'consent_version', required: false, max: 32 }))
    }
    if (subNames.indexOf('consent_at') === -1) {
      pushSubscriptions.fields.add(new DateField({ name: 'consent_at', required: false }))
    }
    app.save(pushSubscriptions)

    // --- push_outbox: kolejka komunikatow (bez danych osobowych) ------------
    let exists = true
    try {
      app.findCollectionByNameOrId('push_outbox')
    } catch {
      exists = false
    }
    if (!exists) {
      const pushOutbox = new Collection({
        type: 'base',
        name: 'push_outbox',
        listRule: null,
        viewRule: null,
        createRule: null,
        updateRule: null,
        deleteRule: null,
      })
      pushOutbox.fields.add(
        new RelationField({
          name: 'pilgrimage',
          required: true,
          minSelect: 1,
          maxSelect: 1,
          cascadeDelete: true,
          collectionId: pilgrimages.id,
        }),
      )
      pushOutbox.fields.add(
        new RelationField({
          name: 'event',
          required: false,
          minSelect: 0,
          maxSelect: 1,
          cascadeDelete: false,
          collectionId: events.id,
        }),
      )
      pushOutbox.fields.add(new TextField({ name: 'title', required: true, max: 200 }))
      pushOutbox.fields.add(new TextField({ name: 'body', required: true, max: 500 }))
      pushOutbox.fields.add(new TextField({ name: 'url', required: true, max: 300 }))
      pushOutbox.fields.add(new NumberField({ name: 'attempts', required: false }))
      pushOutbox.fields.add(new TextField({ name: 'last_error', required: false, max: 500 }))
      pushOutbox.fields.add(new DateField({ name: 'sent_at', required: false }))
      pushOutbox.indexes = [
        'CREATE INDEX `idx_push_outbox_pending` ON `push_outbox` (`sent_at`, `created`)',
        'CREATE INDEX `idx_push_outbox_pilgrimage` ON `push_outbox` (`pilgrimage`)',
      ]
      withTimestamps(pushOutbox)
      app.save(pushOutbox)
    }
  },
  (app) => {
    try {
      const pushOutbox = app.findCollectionByNameOrId('push_outbox')
      app.delete(pushOutbox)
    } catch {
      // Kolekcja nie istnieje - nie ma czego cofać.
    }
    const pushSubscriptions = app.findCollectionByNameOrId('push_subscriptions')
    if (pushSubscriptions.fields.fieldNames().indexOf('consent_version') !== -1) {
      pushSubscriptions.fields.removeByName('consent_version')
    }
    if (pushSubscriptions.fields.fieldNames().indexOf('consent_at') !== -1) {
      pushSubscriptions.fields.removeByName('consent_at')
    }
    app.save(pushSubscriptions)
  },
)
