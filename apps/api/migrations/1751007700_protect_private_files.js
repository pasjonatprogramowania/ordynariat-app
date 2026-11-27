// R-07/RODO: pliki prywatnych kolekcji nie mogą być serwowane bez tokenu.
// PocketBase `FileField.protected = false` (domyślnie) udostępnia plik po samym
// URL, mimo reguły `viewRule`. Ustawiamy `protected` dla czatu, dokumentów
// pielgrzymki i plików aktualności; klient dokłada parametr `token` (patrz buildFileUrl).
const PRIVATE_FILES = {
  chat_messages: ['attachments'],
  pilgrimage_documents: ['file'],
  news: ['image', 'file'],
}

migrate(
  (app) => {
    for (const [collection, fields] of Object.entries(PRIVATE_FILES)) {
      const col = app.findCollectionByNameOrId(collection)
      for (const name of fields) {
        const field = col.fields.getByName(name)
        if (field && 'protected' in field) {
          field.protected = true
          app.save(col)
        }
      }
    }
  },
  (app) => {
    for (const [collection, fields] of Object.entries(PRIVATE_FILES)) {
      try {
        const col = app.findCollectionByNameOrId(collection)
        for (const name of fields) {
          const field = col.fields.getByName(name)
          if (field && 'protected' in field) {
            field.protected = false
            app.save(col)
          }
        }
      } catch {
        /* kolekcja mogła nie istnieć w starszej bazie */
      }
    }
  },
)
