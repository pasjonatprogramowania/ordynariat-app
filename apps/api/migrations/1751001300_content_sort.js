// Migracja: pole `content_length` w `songs` i `prayers` (ADR-0022 pkt 9).
//
// Listy śpiewnika i modlitw sortuje serwer; długość treści pozwala ustawić
// porządek „najkrótsze / najdłuższe” bez pobierania rekordów do klienta.
// Pole wypełnia importer treści (`apps/api/content/import.mjs`). Reguły
// dostępu się nie zmieniają — pole jest tylko do odczytu i sortowania.
migrate(
  (app) => {
    for (const name of ['songs', 'prayers']) {
      const collection = app.findCollectionByNameOrId(name)
      collection.fields.add(new NumberField({ name: 'content_length', required: false }))
      app.save(collection)
    }
  },
  (app) => {
    for (const name of ['songs', 'prayers']) {
      const collection = app.findCollectionByNameOrId(name)
      collection.fields.removeByName('content_length')
      app.save(collection)
    }
  },
)
