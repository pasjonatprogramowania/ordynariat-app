// ADR-0063: usunięcie wiadomości czatu = nagrobek (`deleted_at`, `deleted_by`).
// Twarde DELETE przez API zabronione (deleteRule = null); usuwa endpoint
// POST /api/ordynariat/chat/messages/{id}/delete (hooks/chatMessageDelete.pb.js).
// `down` przywraca poprzednią regułę i usuwa pola (nagrobki stają się zwykłymi rekordami).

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
  },
  (app) => {
    const messages = app.findCollectionByNameOrId('chat_messages')
    messages.fields.removeByName('deleted_at')
    messages.fields.removeByName('deleted_by')
    messages.deleteRule = PREVIOUS_DELETE_RULE
    app.save(messages)
  },
)
