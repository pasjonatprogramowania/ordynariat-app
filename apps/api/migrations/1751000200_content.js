// Migracja: kolekcje tresci `songs`, `prayers`, `plan_days`, `events`, `map_points`.
// Pola zgodne z docs/architecture/model-danych.md rozdz. 3.5-3.9.
// Reguly dostepu ustawia migracja 1751000400 - tutaj sa celowo zamkniete (null).
//
// UWAGA: slownik chwtow `chords` NIE trafia do bazy - to dane wejsciowe biblioteki
// `svguitar`, zostaja w bundlu klienta (docs/architecture/model-danych.md § 3.5).
//
// PocketBase 0.40.5 NIE dodaje sam kolumn `created`/`updated` do kolekcji
// tworzonych migracja (robi to panel admina) - deklarujemy je jawnie.
const withTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}
migrate(
  (app) => {
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    const groups = app.findCollectionByNameOrId('groups')

    // --- songs ------------------------------------------------------------
    const songs = new Collection({
      type: 'base',
      name: 'songs',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    songs.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    songs.fields.add(new TextField({ name: 'slug', required: true, max: 120 }))
    songs.fields.add(new TextField({ name: 'title', required: true, max: 200 }))
    songs.fields.add(new TextField({ name: 'author', required: false, max: 120 }))
    songs.fields.add(new TextField({ name: 'category', required: false, max: 80 }))
    songs.fields.add(new JSONField({ name: 'tags', required: false, maxSize: 20000 }))
    // Kontrakt ksztaltu: Array<{ "text": string, "chords": string }>.
    songs.fields.add(new JSONField({ name: 'lines', required: true, maxSize: 200000 }))
    songs.fields.add(new NumberField({ name: 'sort_order', required: false }))
    songs.fields.add(new BoolField({ name: 'is_published', required: false }))
    songs.indexes = ['CREATE UNIQUE INDEX `idx_songs_pilgrimage_slug` ON `songs` (`pilgrimage`, `slug`)']
    withTimestamps(songs)
    app.save(songs)

    // --- prayers ----------------------------------------------------------
    const prayers = new Collection({
      type: 'base',
      name: 'prayers',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    prayers.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    prayers.fields.add(new TextField({ name: 'slug', required: true, max: 120 }))
    prayers.fields.add(new TextField({ name: 'title', required: true, max: 200 }))
    prayers.fields.add(new TextField({ name: 'category', required: false, max: 80 }))
    prayers.fields.add(new TextField({ name: 'subtitle', required: false, max: 200 }))
    // Pole `editor` - klient renderuje tresc jako tekst, zakaz `v-html`.
    prayers.fields.add(new EditorField({ name: 'body', required: true }))
    prayers.fields.add(new NumberField({ name: 'sort_order', required: false }))
    prayers.fields.add(new BoolField({ name: 'is_published', required: false }))
    prayers.indexes = [
      'CREATE UNIQUE INDEX `idx_prayers_pilgrimage_slug` ON `prayers` (`pilgrimage`, `slug`)',
    ]
    withTimestamps(prayers)
    app.save(prayers)

    // --- plan_days --------------------------------------------------------
    const planDays = new Collection({
      type: 'base',
      name: 'plan_days',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    planDays.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    // Realna data ISO (nie etykieta "Dzien 1: 15 sierpnia").
    planDays.fields.add(new DateField({ name: 'date', required: true }))
    planDays.fields.add(new NumberField({ name: 'day_number', required: true }))
    planDays.fields.add(new TextField({ name: 'title', required: false, max: 200 }))
    planDays.fields.add(new TextField({ name: 'route', required: false, max: 300 }))
    planDays.fields.add(new BoolField({ name: 'is_published', required: false }))
    planDays.indexes = [
      'CREATE UNIQUE INDEX `idx_plan_days_pilgrimage_number` ON `plan_days` (`pilgrimage`, `day_number`)',
    ]
    withTimestamps(planDays)
    app.save(planDays)

    // --- events -----------------------------------------------------------
    const events = new Collection({
      type: 'base',
      name: 'events',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    // Denormalizowane pole `pilgrimage` obok relacji do dnia - zeby reguly
    // dostepu nie musialy przechodzic przez relacje (model danych § 3.8).
    events.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    events.fields.add(
      new RelationField({
        name: 'day',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: planDays.id,
      }),
    )
    events.fields.add(new TextField({ name: 'slug', required: true, max: 120 }))
    events.fields.add(new TextField({ name: 'title', required: true, max: 200 }))
    events.fields.add(
      new SelectField({
        name: 'type',
        required: true,
        maxSelect: 1,
        values: ['departure', 'mass', 'meal', 'rest', 'prayer', 'transport', 'other'],
      }),
    )
    events.fields.add(new DateField({ name: 'starts_at', required: true }))
    events.fields.add(new DateField({ name: 'ends_at', required: false }))
    events.fields.add(new TextField({ name: 'place_name', required: false, max: 160 }))
    events.fields.add(new TextField({ name: 'address', required: false, max: 300 }))
    events.fields.add(new NumberField({ name: 'lat', required: false }))
    events.fields.add(new NumberField({ name: 'lng', required: false }))
    events.fields.add(new TextField({ name: 'description', required: false, max: 2000 }))
    events.fields.add(new JSONField({ name: 'tips', required: false, maxSize: 20000 }))
    // Puste = wydarzenie dla wszystkich.
    events.fields.add(
      new RelationField({
        name: 'groups',
        required: false,
        minSelect: 0,
        maxSelect: 12,
        cascadeDelete: false,
        collectionId: groups.id,
      }),
    )
    events.fields.add(new TextField({ name: 'contact_name', required: false, max: 120 }))
    events.fields.add(new TextField({ name: 'contact_role', required: false, max: 120 }))
    events.fields.add(new TextField({ name: 'contact_phone', required: false, max: 40 }))
    events.fields.add(new NumberField({ name: 'sort_order', required: false }))
    events.indexes = [
      'CREATE UNIQUE INDEX `idx_events_pilgrimage_slug` ON `events` (`pilgrimage`, `slug`)',
      'CREATE INDEX `idx_events_day` ON `events` (`day`)',
      'CREATE INDEX `idx_events_starts_at` ON `events` (`starts_at`)',
    ]
    withTimestamps(events)
    app.save(events)

    // --- map_points -------------------------------------------------------
    const mapPoints = new Collection({
      type: 'base',
      name: 'map_points',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    mapPoints.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    mapPoints.fields.add(new TextField({ name: 'name', required: true, max: 160 }))
    mapPoints.fields.add(new TextField({ name: 'description', required: false, max: 1000 }))
    mapPoints.fields.add(new NumberField({ name: 'lat', required: true }))
    mapPoints.fields.add(new NumberField({ name: 'lng', required: true }))
    mapPoints.fields.add(new TextField({ name: 'category', required: false, max: 80 }))
    // Liczba, nie "2,4 km" (model danych § 3.9).
    mapPoints.fields.add(new NumberField({ name: 'distance_km', required: false }))
    mapPoints.fields.add(new BoolField({ name: 'is_published', required: false }))
    mapPoints.indexes = ['CREATE INDEX `idx_map_points_pilgrimage` ON `map_points` (`pilgrimage`)']
    withTimestamps(mapPoints)
    app.save(mapPoints)
  },
  (app) => {
    for (const name of ['map_points', 'events', 'plan_days', 'prayers', 'songs']) {
      const collection = app.findCollectionByNameOrId(name)
      app.delete(collection)
    }
  },
)
