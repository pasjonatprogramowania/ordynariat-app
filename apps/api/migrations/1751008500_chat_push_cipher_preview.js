// ADR-0063 pkt 4: push o wzmiance niesie szyfrogram podglądu (nie jawny tekst).
// `cipher_preview` = { ciphertext, iv, version, author }; kolejka dostępna tylko dla push-workera.
migrate(
  (app) => {
    const outbox = app.findCollectionByNameOrId('chat_push_outbox')
    outbox.fields.add(new JSONField({ name: 'cipher_preview', required: false, maxSize: 4000 }))
    app.save(outbox)
  },
  (app) => {
    const outbox = app.findCollectionByNameOrId('chat_push_outbox')
    outbox.fields.removeByName('cipher_preview')
    app.save(outbox)
  },
)
