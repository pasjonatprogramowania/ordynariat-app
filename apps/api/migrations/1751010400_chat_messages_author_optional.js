// #525: po twardym usunięciu konta uczestnika wiadomości czatu zostają jako nagrobek
// (ADR-0063). Relacja `author` musi być opcjonalna, żeby usunięcie konta wyczyściło
// powiązanie (cascadeDelete: false) bez kasowania rekordów wiadomości.
migrate(
  (app) => {
    const messages = app.findCollectionByNameOrId('chat_messages')
    const author = messages.fields.getByName('author')
    if (author) {
      author.required = false
      author.cascadeDelete = false
      app.save(messages)
    }
  },
  (app) => {
    const messages = app.findCollectionByNameOrId('chat_messages')
    const author = messages.fields.getByName('author')
    if (author) {
      author.required = true
      author.cascadeDelete = false
      app.save(messages)
    }
  },
)
