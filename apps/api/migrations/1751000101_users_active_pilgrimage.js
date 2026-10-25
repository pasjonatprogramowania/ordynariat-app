// Migracja: pole `users.active_pilgrimage` (relacja do `pilgrimages`).
// Osobna migracja, bo kolekcja `pilgrimages` powstaje dopiero w 1751000100,
// a `users` jest wbudowana w PocketBase (typ auth) - dlatego tylko dokladamy pole.
// Pole jest wyłącznie kontekstem startowym UI; relacje uzytkownik<->pielgrzymka
// wynikaja z kolekcji `participants` (docs/architecture/model-danych.md § 3.1).
migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')

    if (users.fields.fieldNames().indexOf('active_pilgrimage') === -1) {
      users.fields.add(
        new RelationField({
          name: 'active_pilgrimage',
          required: false,
          minSelect: 0,
          maxSelect: 1,
          cascadeDelete: false,
          collectionId: pilgrimages.id,
        }),
      )
    }

    app.save(users)
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    if (users.fields.fieldNames().indexOf('active_pilgrimage') !== -1) {
      users.fields.removeByName('active_pilgrimage')
    }
    app.save(users)
  },
)
