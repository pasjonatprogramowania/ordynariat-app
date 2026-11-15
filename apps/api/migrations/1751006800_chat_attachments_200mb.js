// Czat: limit pojedynczego załącznika podniesiony do 200 MB (dowolny format).
// Pole `attachments` ma `mimeTypes = []`, więc PB nie blokuje typu pliku.
migrate(
  (app) => {
    const messages = app.findCollectionByNameOrId('chat_messages')
    const field = messages.fields.getByName('attachments')
    if (field) {
      field.maxSize = 200 * 1024 * 1024
      app.save(messages)
    }
  },
  (app) => {
    const messages = app.findCollectionByNameOrId('chat_messages')
    const field = messages.fields.getByName('attachments')
    if (field) {
      field.maxSize = 50 * 1024 * 1024
      app.save(messages)
    }
  },
)
