// Migracja: ogłoszenia pielgrzymki (`news`) i książka kontaktów (`people`).
//
// `people` to baza osób wielokrotnego użytku (organizator, kontakt, prowadzący),
// administrowana wyłącznie w panelu - reguły dostępu ograniczają każdą operację
// do roli admin. Dane osobowe: bez cache po stronie klienta i bez publicznego odczytu.
//
// `news` to treść publiczna, ale wyłącznie dla opublikowanej pielgrzymki i wpisu
// z `is_published = true`. Szkice widzi tylko admin - ten sam wzorzec co pieśni
// i modlitwy (migracja 1751000400).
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
const PUBLIC_PUBLISHED = `(pilgrimage.status = "published" && is_published = true) || ${ADMIN}`

migrate(
  (app) => {
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')

    // --- people -------------------------------------------------------
    if (!collectionExists(app, 'people')) {
      const people = new Collection({
        type: 'base',
        name: 'people',
        listRule: ADMIN,
        viewRule: ADMIN,
        createRule: ADMIN,
        updateRule: ADMIN,
        deleteRule: ADMIN,
      })
      people.fields.add(
        new RelationField({
          name: 'pilgrimage',
          required: true,
          minSelect: 1,
          maxSelect: 1,
          cascadeDelete: false,
          collectionId: pilgrimages.id,
        }),
      )
      people.fields.add(new TextField({ name: 'name', required: true, max: 160 }))
      people.fields.add(new TextField({ name: 'role', required: false, max: 120 }))
      people.fields.add(new TextField({ name: 'phone', required: false, max: 40 }))
      people.fields.add(new EmailField({ name: 'email', required: false }))
      people.fields.add(new TextField({ name: 'notes', required: false, max: 1000 }))
      people.fields.add(new NumberField({ name: 'sort_order', required: false }))
      people.indexes = ['CREATE INDEX `idx_people_pilgrimage` ON `people` (`pilgrimage`)']
      withTimestamps(people)
      app.save(people)
    }

    // --- news ---------------------------------------------------------
    if (!collectionExists(app, 'news')) {
      const news = new Collection({
        type: 'base',
        name: 'news',
        listRule: PUBLIC_PUBLISHED,
        viewRule: PUBLIC_PUBLISHED,
        createRule: ADMIN,
        updateRule: ADMIN,
        deleteRule: ADMIN,
      })
      news.fields.add(
        new RelationField({
          name: 'pilgrimage',
          required: true,
          minSelect: 1,
          maxSelect: 1,
          cascadeDelete: false,
          collectionId: pilgrimages.id,
        }),
      )
      news.fields.add(new TextField({ name: 'title', required: true, max: 200 }))
      // Tekst, nie `editor`: treść ogłoszenia renderujemy jako tekst (zakaz `v-html`).
      news.fields.add(new TextField({ name: 'body', required: true, max: 20000 }))
      news.fields.add(new TextField({ name: 'excerpt', required: false, max: 500 }))
      news.fields.add(new URLField({ name: 'image_url', required: false }))
      news.fields.add(new URLField({ name: 'file_url', required: false }))
      news.fields.add(new URLField({ name: 'link_url', required: false }))
      news.fields.add(new TextField({ name: 'link_title', required: false, max: 200 }))
      news.fields.add(new BoolField({ name: 'is_published', required: false }))
      news.fields.add(new DateField({ name: 'published_at', required: false }))
      news.fields.add(new TextField({ name: 'author_name', required: false, max: 120 }))
      news.fields.add(new TextField({ name: 'author_role', required: false, max: 120 }))
      news.fields.add(new TextField({ name: 'author_phone', required: false, max: 40 }))
      news.fields.add(new NumberField({ name: 'sort_order', required: false }))
      news.indexes = [
        'CREATE INDEX `idx_news_pilgrimage` ON `news` (`pilgrimage`)',
        'CREATE INDEX `idx_news_published_at` ON `news` (`is_published`, `published_at`)',
      ]
      withTimestamps(news)
      app.save(news)
    }
  },
  (app) => {
    for (const name of ['news', 'people']) {
      if (collectionExists(app, name)) {
        app.delete(app.findCollectionByNameOrId(name))
      }
    }
  },
)
