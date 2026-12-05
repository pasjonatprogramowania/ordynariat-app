// ADR-0063: usunięcie wiadomości czatu = nagrobek (`deleted_at`, `deleted_by`).
// Twarde DELETE przez API zabronione (deleteRule = null); usuwa endpoint
// POST /api/ordynariat/chat/messages/{id}/delete (hooks/chatMessageDelete.pb.js).
// Szyfrogram usuniętej wiadomości przenosimy do `chat_message_archive` (tylko superuser,
// wszystkie reguły null) i czyścimy w `chat_messages`: inaczej członek pokoju odtworzyłby go
// filtrem (`ciphertext~"ab%"`), sortowaniem albo przez relację z innej kolekcji.
// `down` przywraca poprzednią regułę i usuwa nowe pola oraz archiwum.

const PREVIOUS_DELETE_RULE =
  'author = @request.auth.id || (@request.auth.role = "admin" && room.pilgrimage = @request.auth.assigned_pilgrimage && room_type != "direct") || (@request.auth.is_superadmin = true && room_type != "direct")'

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const messages = app.findCollectionByNameOrId('chat_messages')
    messages.fields.add(new DateField({ name: 'deleted_at', required: false }))
    messages.fields.add(
      new RelationField({
        name: 'deleted_by',
        required: false,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    messages.deleteRule = null
    app.save(messages)

    const archive = new Collection({
      type: 'base',
      name: 'chat_message_archive',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    archive.fields.add(
      new RelationField({
        name: 'message',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: messages.id,
      }),
    )
    archive.fields.add(new TextField({ name: 'ciphertext', required: false, max: 24000 }))
    archive.fields.add(new TextField({ name: 'iv', required: false, max: 64 }))
    archive.fields.add(new NumberField({ name: 'key_version', required: false, min: 0, onlyInt: true }))
    archive.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
    archive.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
    archive.indexes = [
      'CREATE UNIQUE INDEX `idx_chat_message_archive_message` ON `chat_message_archive` (`message`)',
    ]
    app.save(archive)
  },
  (app) => {
    // Bez utraty danych: szyfrogram wraca do wiadomości przed usunięciem archiwum.
    for (const row of app.findAllRecords('chat_message_archive')) {
      try {
        const msg = app.findRecordById('chat_messages', row.get('message'))
        msg.set('ciphertext', row.get('ciphertext'))
        msg.set('iv', row.get('iv'))
        app.saveNoValidate(msg)
      } catch {
        /* wiadomość usunięta twardo — archiwum i tak znika kaskadą */
      }
    }
    app.delete(app.findCollectionByNameOrId('chat_message_archive'))
    const messages = app.findCollectionByNameOrId('chat_messages')
    messages.fields.removeByName('deleted_at')
    messages.fields.removeByName('deleted_by')
    messages.deleteRule = PREVIOUS_DELETE_RULE
    app.save(messages)
  },
)
