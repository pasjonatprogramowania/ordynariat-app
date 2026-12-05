// ADR-0063 pkt 2: grupy wzmianek (`@autokar-1`) — sztab zapisuje listę członków pokoju,
// czytają członkowie pokoju. Zapis walidują hooki (hooks/chatMentionGroups.pb.js), bo reguły
// nie wyrażają „sztabu pokoju” (opiekun podgrupy, twórca podgrupy).
// `down` usuwa tylko tę kolekcję.

const AUTH = '@request.auth.id != ""'

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const rooms = app.findCollectionByNameOrId('chat_rooms')
    const read = app.findCollectionByNameOrId('chat_polls').listRule

    const groups = new Collection({
      type: 'base',
      name: 'chat_mention_groups',
      listRule: read,
      viewRule: read,
      createRule: AUTH,
      updateRule: AUTH,
      deleteRule: AUTH,
    })
    groups.fields.add(
      new RelationField({
        name: 'room',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: rooms.id,
      }),
    )
    groups.fields.add(
      new TextField({ name: 'tag', required: true, min: 2, max: 24, pattern: '^[a-z0-9-]{2,24}$' }),
    )
    groups.fields.add(
      new RelationField({
        name: 'members',
        required: false,
        minSelect: 0,
        maxSelect: 200,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    groups.fields.add(
      new RelationField({
        name: 'created_by',
        required: false,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    groups.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
    groups.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
    groups.indexes = [
      'CREATE UNIQUE INDEX `idx_chat_mention_groups_room_tag` ON `chat_mention_groups` (`room`, `tag`)',
    ]
    app.save(groups)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId('chat_mention_groups'))
  },
)
