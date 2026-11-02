// Migracja: anonimowe opinie i zgłoszenia błędów w pieśniach.
//
// `feedback` NIE ma relacji do użytkownika ani pielgrzymki - anonimowość jest
// wymogiem modelu (RODO). Create jest publiczny (createRule ""), odczyt i edycja
// wyłącznie dla roli admin. Publiczny zapis bez przełącznika blokuje hook
// `hooks/feedback.pb.js` dla `source = anonymous_survey`.
//
// `feedback_settings` to jeden rekord tworzony przez administratora w panelu.
// BRAK rekordu domyślnego: aplikacja traktuje brak wiersza jak `false`, więc
// formularz anonimowej opinii jest wyłączony do momentu świadomego włączenia.
// Publiczny odczyt flagi jest bezpieczny - to nie dane osobowe.
//
// PocketBase 0.40.5 NIE dodaje sam kolumn `created`/`updated` do kolekcji
// tworzonych migracją - deklarujemy je jawnie przez `withTimestamps`.
const withTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}

const collectionExists = (app, name) => {
  try {
    app.findCollectionByNameOrId(name)
    return true
  } catch {
    return false
  }
}

const ADMIN = '@request.auth.role = "admin"'

migrate(
  (app) => {
    // --- feedback -----------------------------------------------------
    if (!collectionExists(app, 'feedback')) {
      const feedback = new Collection({
        type: 'base',
        name: 'feedback',
        listRule: ADMIN,
        viewRule: ADMIN,
        createRule: '',
        updateRule: ADMIN,
        deleteRule: ADMIN,
      })
      feedback.fields.add(
        new SelectField({
          name: 'source',
          required: true,
          maxSelect: 1,
          values: ['song_report', 'anonymous_survey'],
        }),
      )
      feedback.fields.add(
        new SelectField({
          name: 'category',
          required: true,
          maxSelect: 1,
          values: [
            'pilgrimage_opinion',
            'app_bug',
            'content_error',
            'map_issue',
            'schedule_issue',
            'login_issue',
            'accessibility',
            'suggestion',
            'complaint',
            'song_report',
            'other',
          ],
        }),
      )
      // Pole tekstowe z limitem 10 000 znaków - świadomie nie `editor`, żeby
      // treść była zawsze traktowana jak tekst (bez HTML od anonimowego autora).
      feedback.fields.add(new TextField({ name: 'message', required: true, max: 10000 }))
      feedback.fields.add(new TextField({ name: 'song_slug', required: false, max: 160 }))
      feedback.fields.add(new TextField({ name: 'song_title', required: false, max: 200 }))
      feedback.fields.add(
        new SelectField({
          name: 'university',
          required: false,
          maxSelect: 1,
          values: ['wat', 'law', 'awl', 'amw', 'umed', 'other', 'not_specified'],
        }),
      )
      feedback.fields.add(new TextField({ name: 'university_other', required: false, max: 200 }))
      feedback.fields.add(
        new SelectField({
          name: 'gender',
          required: false,
          maxSelect: 1,
          values: ['female', 'male', 'other', 'not_specified'],
        }),
      )
      feedback.fields.add(
        new SelectField({
          name: 'age',
          required: false,
          maxSelect: 1,
          values: ['under_18', '18_24', '25_34', '35_44', '45_54', '55_64', '65_plus', 'not_specified'],
        }),
      )
      feedback.indexes = [
        'CREATE INDEX `idx_feedback_category` ON `feedback` (`category`)',
        'CREATE INDEX `idx_feedback_source_created` ON `feedback` (`source`, `created`)',
      ]
      withTimestamps(feedback)
      app.save(feedback)
    }

    // --- feedback_settings --------------------------------------------
    if (!collectionExists(app, 'feedback_settings')) {
      const feedbackSettings = new Collection({
        type: 'base',
        name: 'feedback_settings',
        listRule: '',
        viewRule: '',
        createRule: ADMIN,
        updateRule: ADMIN,
        deleteRule: ADMIN,
      })
      feedbackSettings.fields.add(new BoolField({ name: 'anonymous_enabled', required: false }))
      withTimestamps(feedbackSettings)
      app.save(feedbackSettings)
    }
  },
  (app) => {
    for (const name of ['feedback_settings', 'feedback']) {
      if (collectionExists(app, name)) {
        app.delete(app.findCollectionByNameOrId(name))
      }
    }
  },
)
