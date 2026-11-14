// ADR-0048 / K-2: reguły create dla wiadomości i ankiet czatu.
// Migracja 1751006000 mogła zostać zastosowana w wersji roboczej z warunkiem
// `author = @request.auth.id`, który PocketBase 0.40.5 sprawdza przed hookiem
// i odrzuca payload bez pola `author` (klient go nie wysyła). Hook ustawia
// `author` i weryfikuje członkostwo pokoju, więc reguła wymaga tylko logowania.
const AUTH_ONLY = '@request.auth.id != ""'

const apply = (app, rule) => {
  for (const name of ['chat_messages', 'chat_polls']) {
    try {
      const collection = app.findCollectionByNameOrId(name)
      collection.createRule = rule
      app.save(collection)
    } catch {
      // kolekcja może nie istnieć — pomiń
    }
  }
}

migrate(
  (app) => {
    apply(app, AUTH_ONLY)
  },
  (app) => {
    for (const name of ['chat_messages', 'chat_polls']) {
      try {
        const collection = app.findCollectionByNameOrId(name)
        collection.createRule = '@request.auth.id != "" && author = @request.auth.id'
        app.save(collection)
      } catch {
        // pomiń
      }
    }
  },
)
