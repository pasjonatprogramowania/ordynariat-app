// ADR-0048: przywrócenie reguł create dla reakcji i głosów do postaci
// `user = @request.auth.id`. Migracja 1751006000 mogła zostać zastosowana
// w wersji roboczej z samym `@request.auth.id != ""`; hooki i tak nadpisują
// `user`, ale reguła z porównaniem jest obroną w głąb i zgadza się z
// expected-schema.json oraz docs/architecture/reguly-dostepu.md.
const RULE = '@request.auth.id != "" && user = @request.auth.id'

const apply = (app, rule) => {
  for (const name of ['chat_reactions', 'chat_poll_votes']) {
    try {
      const collection = app.findCollectionByNameOrId(name)
      collection.createRule = rule
      app.save(collection)
    } catch {
      // kolekcja może nie istnieć w starych bazach — pomiń
    }
  }
}

migrate(
  (app) => {
    apply(app, RULE)
  },
  (app) => {
    // rollback: poprzednia wersja robocza dopuszczała samo uwierzytelnienie
    apply(app, '@request.auth.id != ""')
  },
)
