// Migracja: precyzyjny (nieodwracalny) skrót e-maila w security_events.
// Bez niego maskowanie `a***@example.com` koliduje dla wielu kont i udane
// logowanie jednego użytkownika zerowałoby licznik nadużyć innego.
migrate(
  (app) => {
    const collection = app.findCollectionByNameOrId('security_events')
    if (collection.fields.fieldNames().indexOf('email_hash') === -1) {
      collection.fields.add(new TextField({ name: 'email_hash', required: false, max: 128 }))
      app.save(collection)
    }
  },
  (app) => {
    const collection = app.findCollectionByNameOrId('security_events')
    if (collection.fields.fieldNames().indexOf('email_hash') !== -1) {
      collection.fields.removeByName('email_hash')
      app.save(collection)
    }
  },
)
