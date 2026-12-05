// ADR-0063 pkt 4: push o wzmiance niesie szyfrogram podglądu (nie jawny tekst).
// `cipher_preview` = { ciphertext, iv, version, author }; kolejka dostępna tylko dla push-workera.
// `message` wiąże wiersz z wiadomością: usunięcie (nagrobek) kasuje niewysłane wiersze z jej szyfrogramem.
migrate(
  (app) => {
    const outbox = app.findCollectionByNameOrId('chat_push_outbox')
    outbox.fields.add(new JSONField({ name: 'cipher_preview', required: false, maxSize: 4000 }))
    outbox.fields.add(
      new RelationField({
        name: 'message',
        required: false,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: app.findCollectionByNameOrId('chat_messages').id,
      }),
    )
    app.save(outbox)
  },
  (app) => {
    const outbox = app.findCollectionByNameOrId('chat_push_outbox')
    outbox.fields.removeByName('cipher_preview')
    outbox.fields.removeByName('message')
    app.save(outbox)
  },
)
