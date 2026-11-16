// Migracja: kolekcje domenowe `pilgrimages`, `groups`, `participants`.
// Pola zgodne z docs/architecture/model-danych.md rozdz. 3.2-3.4.
// Reguły dostępu ustawia migracja 1751000400 - tutaj są celowo zamknięte (null).
//
// PocketBase 0.40.5 NIE dodaje sam kolumn `created`/`updated` do kolekcji
// tworzonych migracją (robi to panel admina) - bez jawnej deklaracji tych pól
// nie ma kolumny `created`, a indeks `idx_access_logs_created` nie da się utworzyć.
// To są własne pola dat PocketBase (`autodate`), nie własny znacznik czasu.
const withTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}

migrate(
  (app) => {
    // --- pilgrimages -----------------------------------------------------
    const pilgrimages = new Collection({
      type: 'base',
      name: 'pilgrimages',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    pilgrimages.fields.add(new TextField({ name: 'name', required: true, max: 200 }))
    pilgrimages.fields.add(new TextField({ name: 'slug', required: true, max: 120 }))
    pilgrimages.fields.add(new NumberField({ name: 'edition', required: true }))
    pilgrimages.fields.add(new DateField({ name: 'start_date', required: true }))
    pilgrimages.fields.add(new DateField({ name: 'end_date', required: true }))
    pilgrimages.fields.add(new EditorField({ name: 'description', required: false }))
    pilgrimages.fields.add(new FileField({ name: 'hero_image', required: false, maxSelect: 1 }))
    pilgrimages.fields.add(
      new SelectField({
        name: 'status',
        required: true,
        maxSelect: 1,
        values: ['draft', 'published', 'archived'],
      }),
    )
    pilgrimages.fields.add(new BoolField({ name: 'enrollment_open', required: false }))
    pilgrimages.fields.add(new DateField({ name: 'enrollment_opens_at', required: false }))
    pilgrimages.fields.add(new DateField({ name: 'enrollment_closes_at', required: false }))
    pilgrimages.fields.add(new NumberField({ name: 'capacity', required: false }))
    pilgrimages.fields.add(new TextField({ name: 'contact_name', required: false, max: 120 }))
    pilgrimages.fields.add(new TextField({ name: 'contact_phone', required: false, max: 40 }))
    pilgrimages.fields.add(new EmailField({ name: 'contact_email', required: false }))
    pilgrimages.fields.add(new URLField({ name: 'privacy_policy_url', required: false }))
    pilgrimages.fields.add(new BoolField({ name: 'collect_pesel', required: false }))
    pilgrimages.fields.add(new NumberField({ name: 'retention_months', required: true }))
    // Token publicznego feedu ICS - min. 32 znaki, unikalny (zadanie C-01).
    // `min: 32` egzekwuje długość w samej bazie (PocketBase TextField.min):
    // pole jest opcjonalne, więc pusta wartość przechodzi, a każda niepusta
    // musi mieć co najmniej 32 znaki.
    // Pusty ical_token jest losowany przez bazę (unikalny indeks nie przyjmie dwóch pustych wartości).
    // `hidden: true` — pole nie jest zwracane w publicznych listingach (bezpieczeństwo C-02).
    pilgrimages.fields.add(
      new TextField({
        name: 'ical_token',
        required: false,
        hidden: true,
        min: 32,
        max: 128,
        autogeneratePattern: '[a-z0-9]{32}',
      }),
    )
    withTimestamps(pilgrimages)
    pilgrimages.indexes = [
      'CREATE UNIQUE INDEX `idx_pilgrimages_slug` ON `pilgrimages` (`slug`)',
      'CREATE INDEX `idx_pilgrimages_status` ON `pilgrimages` (`status`)',
      'CREATE UNIQUE INDEX `idx_pilgrimages_ical_token` ON `pilgrimages` (`ical_token`)',
    ]
    app.save(pilgrimages)

    // --- groups ----------------------------------------------------------
    const groups = new Collection({
      type: 'base',
      name: 'groups',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    groups.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: pilgrimages.id,
      }),
    )
    groups.fields.add(new TextField({ name: 'name', required: true, max: 120 }))
    groups.fields.add(new TextField({ name: 'leader_name', required: false, max: 120 }))
    groups.fields.add(new TextField({ name: 'leader_phone', required: false, max: 40 }))
    groups.fields.add(new TextField({ name: 'color', required: false, max: 32 }))
    groups.fields.add(new NumberField({ name: 'capacity', required: false }))
    groups.fields.add(new NumberField({ name: 'sort_order', required: false }))
    withTimestamps(groups)
    groups.indexes = ['CREATE INDEX `idx_groups_pilgrimage` ON `groups` (`pilgrimage`)']
    app.save(groups)

    // --- participants ----------------------------------------------------
    // Kolekcja `users` jest wbudowana w PocketBase (typ auth) - pobieramy ją,
    // a nie tworzymy od zera (nazwa `users` jest już zajęta).
    const users = app.findCollectionByNameOrId('users')
    const participants = new Collection({
      type: 'base',
      name: 'participants',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    participants.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: pilgrimages.id,
      }),
    )
    // Puste `user` = zapis prowadzony przez organizatora (zapis papierowy).
    participants.fields.add(
      new RelationField({
        name: 'user',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    participants.fields.add(
      new RelationField({
        name: 'group',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: groups.id,
      }),
    )
    participants.fields.add(new TextField({ name: 'first_name', required: true, max: 80 }))
    participants.fields.add(new TextField({ name: 'last_name', required: true, max: 80 }))
    participants.fields.add(new EmailField({ name: 'email', required: true }))
    participants.fields.add(new TextField({ name: 'phone', required: true, max: 40 }))
    participants.fields.add(new DateField({ name: 'birth_date', required: false }))
    // PESEL tylko gdy pielgrzymka ma collect_pesel = true (ADR-0010).
    participants.fields.add(new TextField({ name: 'pesel', required: false, max: 11 }))
    participants.fields.add(new TextField({ name: 'address', required: false, max: 200 }))
    participants.fields.add(
      new SelectField({
        name: 'shirt_size',
        required: false,
        maxSelect: 1,
        values: ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'],
      }),
    )
    // Dane szczególnej kategorii (art. 9 RODO) - tylko za osobną zgodą.
    participants.fields.add(new TextField({ name: 'health_notes', required: false, max: 1000 }))
    participants.fields.add(new TextField({ name: 'emergency_contact_name', required: false, max: 120 }))
    participants.fields.add(new TextField({ name: 'emergency_contact_phone', required: false, max: 40 }))
    participants.fields.add(new TextField({ name: 'notes', required: false, max: 1000 }))
    // Zgody: rejestrowane z datą i wersją treści klauzuli (ADR-0010 § 3).
    participants.fields.add(new BoolField({ name: 'consent_processing', required: false }))
    participants.fields.add(new BoolField({ name: 'consent_health', required: false }))
    participants.fields.add(new BoolField({ name: 'consent_image', required: false }))
    participants.fields.add(new TextField({ name: 'consent_version', required: false, max: 32 }))
    participants.fields.add(new DateField({ name: 'consent_at', required: false }))
    // Tylko skrót adresu IP - nigdy pełny adres (ADR-0010 § 3).
    participants.fields.add(new TextField({ name: 'consent_ip_hash', required: false, max: 128 }))
    participants.fields.add(
      new SelectField({
        name: 'status',
        required: true,
        maxSelect: 1,
        values: ['pending', 'confirmed', 'waitlist', 'cancelled'],
      }),
    )
    participants.indexes = [
      'CREATE INDEX `idx_participants_pilgrimage` ON `participants` (`pilgrimage`)',
      'CREATE INDEX `idx_participants_user` ON `participants` (`user`)',
      'CREATE INDEX `idx_participants_status` ON `participants` (`status`)',
      'CREATE INDEX `idx_participants_pilgrimage_user` ON `participants` (`pilgrimage`, `user`)',
    ]
    withTimestamps(participants)
    app.save(participants)
  },
  (app) => {
    for (const name of ['participants', 'groups', 'pilgrimages']) {
      const collection = app.findCollectionByNameOrId(name)
      app.delete(collection)
    }
  },
)
