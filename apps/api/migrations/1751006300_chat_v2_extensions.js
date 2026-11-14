// ADR-0049: rozszerzenie czatu v2 — pokoje 1-na-1 (direct), odpowiedzi, wzmianki, przypięcia i wyciszenie.
// PocketBase 0.40.5. Reguły rozdzielają ściśle gałąź direct (wyłącznie dm_participants)
// od kanałów pielgrzymkowych i grupowych (gdzie admin widzi całą przypisaną pielgrzymkę).

const SUPER = '@request.auth.is_superadmin = true'
const ADMIN_OF = (field) => `(@request.auth.role = "admin" && ${field} = @request.auth.assigned_pilgrimage)`
const PARTICIPANT_PILGRIMAGE = (pilgrimageField) =>
  `@collection.participants.pilgrimage ?= ${pilgrimageField} && @collection.participants.user ?= @request.auth.id && @collection.participants.status != "cancelled"`
const PARTICIPANT_GROUP = (groupField) =>
  `@collection.participants.group ?= ${groupField} && @collection.participants.user ?= @request.auth.id && @collection.participants.status != "cancelled"`
const GUARDIAN_GROUP = (groupField, pilgrimageField) =>
  `(@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && ${groupField} != "" && @request.auth.guardian_group = ${groupField} && @request.auth.assigned_pilgrimage = ${pilgrimageField})`
const GUARDIAN_PILGRIMAGE = (pilgrimageField) =>
  `(@request.auth.role = "opiekun" && @request.auth.assigned_pilgrimage = ${pilgrimageField})`

const ROOM_READ_V2 =
  `(${SUPER} && room_type != "direct")` +
  ` || (room_type != "direct" && group = "" && (${PARTICIPANT_PILGRIMAGE('pilgrimage')}))` +
  ` || (room_type != "direct" && group != "" && (${PARTICIPANT_GROUP('group')}))` +
  ` || (room_type != "direct" && ${GUARDIAN_GROUP('group', 'pilgrimage')})` +
  ` || (room_type != "direct" && group = "" && ${GUARDIAN_PILGRIMAGE('pilgrimage')})` +
  ` || (room_type != "direct" && ${ADMIN_OF('pilgrimage')})` +
  ` || (room_type = "direct" && dm_participants ?= @request.auth.id)`

const MSG_READ_V2 =
  `(${SUPER} && room_type != "direct")` +
  ` || (room_type != "direct" && group = "" && ${PARTICIPANT_PILGRIMAGE('pilgrimage')})` +
  ` || (room_type != "direct" && group != "" && ${PARTICIPANT_GROUP('group')})` +
  ` || (room_type != "direct" && ${GUARDIAN_GROUP('group', 'pilgrimage')})` +
  ` || (room_type != "direct" && group = "" && ${GUARDIAN_PILGRIMAGE('pilgrimage')})` +
  ` || (room_type != "direct" && ${ADMIN_OF('pilgrimage')})` +
  ` || (room_type = "direct" && dm_participants ?= @request.auth.id)`

const REACTION_READ_V2 =
  `(${SUPER} && message.room_type != "direct")` +
  ` || (message.room_type != "direct" && message.group = "" && @collection.participants.pilgrimage ?= message.pilgrimage && @collection.participants.user ?= @request.auth.id && @collection.participants.status != "cancelled")` +
  ` || (message.room_type != "direct" && message.group != "" && @collection.participants.group ?= message.group && @collection.participants.user ?= @request.auth.id && @collection.participants.status != "cancelled")` +
  ` || (message.room_type != "direct" && @request.auth.role = "opiekun" && @request.auth.guardian_group != "" && message.group != "" && @request.auth.guardian_group = message.group && @request.auth.assigned_pilgrimage = message.pilgrimage)` +
  ` || (message.room_type != "direct" && @request.auth.role = "opiekun" && message.group = "" && @request.auth.assigned_pilgrimage = message.pilgrimage)` +
  ` || (message.room_type != "direct" && @request.auth.role = "admin" && message.pilgrimage = @request.auth.assigned_pilgrimage)` +
  ` || (message.room_type = "direct" && message.dm_participants ?= @request.auth.id)`

const POLL_READ_V2 =
  `(${SUPER} && room.room_type != "direct")` +
  ` || (room.room_type != "direct" && room.group = "" && ${PARTICIPANT_PILGRIMAGE('room.pilgrimage')})` +
  ` || (room.room_type != "direct" && room.group != "" && ${PARTICIPANT_GROUP('room.group')})` +
  ` || (room.room_type != "direct" && ${GUARDIAN_GROUP('room.group', 'room.pilgrimage')})` +
  ` || (room.room_type != "direct" && room.group = "" && ${GUARDIAN_PILGRIMAGE('room.pilgrimage')})` +
  ` || (room.room_type != "direct" && ${ADMIN_OF('room.pilgrimage')})` +
  ` || (room.room_type = "direct" && room.dm_participants ?= @request.auth.id)`

const POLL_VOTE_READ_V2 = POLL_READ_V2.replace(/room\./g, 'poll.room.')

const addTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    const groups = app.findCollectionByNameOrId('groups')
    const mapPoints = app.findCollectionByNameOrId('map_points')

    // --- chat_rooms ------------------------------------------------------
    const chatRooms = app.findCollectionByNameOrId('chat_rooms')
    chatRooms.fields.add(
      new SelectField({
        name: 'room_type',
        required: false,
        maxSelect: 1,
        values: ['pilgrimage', 'group', 'direct'],
      }),
    )
    chatRooms.fields.add(
      new RelationField({
        name: 'dm_participants',
        required: false,
        minSelect: 0,
        maxSelect: 2,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    chatRooms.fields.add(new TextField({ name: 'dm_pair_key', required: false, max: 200 }))
    chatRooms.fields.add(new JSONField({ name: 'dm_labels', required: false, maxSize: 5000 }))
    chatRooms.fields.add(new TextField({ name: 'description', required: false, max: 500 }))
    chatRooms.listRule = ROOM_READ_V2
    chatRooms.viewRule = ROOM_READ_V2
    chatRooms.indexes = [
      'CREATE INDEX `idx_chat_rooms_pilgrimage` ON `chat_rooms` (`pilgrimage`)',
      'CREATE INDEX `idx_chat_rooms_group` ON `chat_rooms` (`group`)',
      "CREATE UNIQUE INDEX `idx_chat_rooms_pilgrimage_room` ON `chat_rooms` (`pilgrimage`) WHERE `room_type` = 'pilgrimage'",
      "CREATE UNIQUE INDEX `idx_chat_rooms_group_room` ON `chat_rooms` (`pilgrimage`, `group`) WHERE `room_type` = 'group'",
      "CREATE UNIQUE INDEX `idx_chat_rooms_dm_pair` ON `chat_rooms` (`dm_pair_key`) WHERE `room_type` = 'direct' AND `dm_pair_key` != ''",
    ]
    app.save(chatRooms)

    try {
      app
        .db()
        .newQuery(
          "UPDATE chat_rooms SET room_type = CASE WHEN `group` != '' THEN 'group' ELSE 'pilgrimage' END WHERE room_type = '' OR room_type IS NULL",
        )
        .execute()
    } catch {
      /* ignore */
    }

    // --- chat_messages ---------------------------------------------------
    const chatMessages = app.findCollectionByNameOrId('chat_messages')
    const msgTypeField = chatMessages.fields.getByName('type')
    if (msgTypeField) {
      msgTypeField.values = ['text', 'image', 'video', 'audio', 'file', 'poll', 'system']
    }
    chatMessages.fields.add(new TextField({ name: 'room_type', required: false, max: 24 }))
    chatMessages.fields.add(
      new RelationField({
        name: 'dm_participants',
        required: false,
        minSelect: 0,
        maxSelect: 2,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    chatMessages.fields.add(
      new RelationField({
        name: 'reply_to',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: chatMessages.id,
      }),
    )
    chatMessages.fields.add(new TextField({ name: 'reply_preview', required: false, max: 200 }))
    chatMessages.fields.add(new TextField({ name: 'reply_author_name', required: false, max: 120 }))
    chatMessages.fields.add(new JSONField({ name: 'mentions', required: false, maxSize: 5000 }))
    chatMessages.fields.add(new TextField({ name: 'system_kind', required: false, max: 60 }))
    chatMessages.fields.add(new JSONField({ name: 'system_meta', required: false, maxSize: 10000 }))
    chatMessages.listRule = MSG_READ_V2
    chatMessages.viewRule = MSG_READ_V2
    chatMessages.deleteRule = `author = @request.auth.id || (@request.auth.role = "admin" && room.pilgrimage = @request.auth.assigned_pilgrimage && room_type != "direct") || (${SUPER} && room_type != "direct")`
    app.save(chatMessages)

    try {
      app
        .db()
        .newQuery(
          "UPDATE chat_messages SET room_type = CASE WHEN `group` != '' THEN 'group' ELSE 'pilgrimage' END WHERE room_type = '' OR room_type IS NULL",
        )
        .execute()
    } catch {
      /* ignore */
    }

    // --- chat_reactions, chat_polls, chat_poll_votes ---------------------
    const chatReactions = app.findCollectionByNameOrId('chat_reactions')
    chatReactions.listRule = REACTION_READ_V2
    chatReactions.viewRule = REACTION_READ_V2
    app.save(chatReactions)

    const chatPolls = app.findCollectionByNameOrId('chat_polls')
    chatPolls.listRule = POLL_READ_V2
    chatPolls.viewRule = POLL_READ_V2
    app.save(chatPolls)

    const chatPollVotes = app.findCollectionByNameOrId('chat_poll_votes')
    chatPollVotes.listRule = POLL_VOTE_READ_V2
    chatPollVotes.viewRule = POLL_VOTE_READ_V2
    app.save(chatPollVotes)

    // --- chat_pins -------------------------------------------------------
    const chatPins = new Collection({
      type: 'base',
      name: 'chat_pins',
      listRule: MSG_READ_V2,
      viewRule: MSG_READ_V2,
      createRule: '@request.auth.id != ""',
      updateRule: `author = @request.auth.id || (room_type != "direct" && @request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) || (room_type != "direct" && ${SUPER})`,
      deleteRule: `author = @request.auth.id || (room_type != "direct" && @request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) || (room_type != "direct" && @request.auth.role = "opiekun" && @request.auth.guardian_group != "" && group = @request.auth.guardian_group && @request.auth.assigned_pilgrimage = pilgrimage) || (room_type != "direct" && ${SUPER})`,
    })
    chatPins.fields.add(
      new RelationField({
        name: 'room',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: chatRooms.id,
      }),
    )
    chatPins.fields.add(
      new RelationField({
        name: 'message',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: chatMessages.id,
      }),
    )
    chatPins.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: pilgrimages.id,
      }),
    )
    chatPins.fields.add(
      new RelationField({
        name: 'group',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: groups.id,
      }),
    )
    chatPins.fields.add(new TextField({ name: 'room_type', required: false, max: 24 }))
    chatPins.fields.add(
      new RelationField({
        name: 'dm_participants',
        required: false,
        minSelect: 0,
        maxSelect: 2,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    chatPins.fields.add(
      new SelectField({
        name: 'kind',
        required: true,
        maxSelect: 1,
        values: ['pin', 'announcement', 'reminder'],
      }),
    )
    chatPins.fields.add(new TextField({ name: 'title', required: false, max: 160 }))
    chatPins.fields.add(new TextField({ name: 'body', required: true, max: 1200 }))
    chatPins.fields.add(
      new RelationField({
        name: 'map_point',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: mapPoints.id,
      }),
    )
    chatPins.fields.add(
      new RelationField({
        name: 'author',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    chatPins.fields.add(new TextField({ name: 'author_name', required: true, max: 120 }))
    chatPins.fields.add(new DateField({ name: 'expires_at', required: false }))
    chatPins.fields.add(new DateField({ name: 'event_at', required: false }))
    addTimestamps(chatPins)
    chatPins.indexes = [
      'CREATE INDEX `idx_chat_pins_room` ON `chat_pins` (`room`)',
      'CREATE INDEX `idx_chat_pins_pilgrimage` ON `chat_pins` (`pilgrimage`)',
      'CREATE INDEX `idx_chat_pins_expires` ON `chat_pins` (`expires_at`)',
    ]
    app.save(chatPins)

    // --- chat_room_prefs -------------------------------------------------
    const chatRoomPrefs = new Collection({
      type: 'base',
      name: 'chat_room_prefs',
      listRule: 'user = @request.auth.id',
      viewRule: 'user = @request.auth.id',
      createRule: '@request.auth.id != "" && user = @request.auth.id',
      updateRule: 'user = @request.auth.id',
      deleteRule: `user = @request.auth.id || ${SUPER}`,
    })
    chatRoomPrefs.fields.add(
      new RelationField({
        name: 'room',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: chatRooms.id,
      }),
    )
    chatRoomPrefs.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: users.id,
      }),
    )
    chatRoomPrefs.fields.add(new BoolField({ name: 'muted', required: false }))
    chatRoomPrefs.fields.add(new DateField({ name: 'last_shared_at', required: false }))
    addTimestamps(chatRoomPrefs)
    chatRoomPrefs.indexes = [
      'CREATE UNIQUE INDEX `idx_chat_room_prefs_unique` ON `chat_room_prefs` (`room`, `user`)',
    ]
    app.save(chatRoomPrefs)
  },
  (app) => {
    for (const name of ['chat_room_prefs', 'chat_pins']) {
      try {
        const col = app.findCollectionByNameOrId(name)
        app.delete(col)
      } catch {
        /* ignore */
      }
    }
    try {
      const chatMessages = app.findCollectionByNameOrId('chat_messages')
      for (const f of [
        'room_type',
        'dm_participants',
        'reply_to',
        'reply_preview',
        'reply_author_name',
        'mentions',
        'system_kind',
        'system_meta',
      ]) {
        chatMessages.fields.removeByName(f)
      }
      const tf = chatMessages.fields.getByName('type')
      if (tf) tf.values = ['text', 'image', 'video', 'audio', 'file', 'poll']
      app.save(chatMessages)
    } catch {
      /* ignore */
    }
    try {
      const chatRooms = app.findCollectionByNameOrId('chat_rooms')
      for (const f of ['room_type', 'dm_participants', 'dm_pair_key', 'dm_labels', 'description']) {
        chatRooms.fields.removeByName(f)
      }
      chatRooms.indexes = [
        'CREATE INDEX `idx_chat_rooms_pilgrimage` ON `chat_rooms` (`pilgrimage`)',
        'CREATE INDEX `idx_chat_rooms_group` ON `chat_rooms` (`group`)',
        'CREATE UNIQUE INDEX `idx_chat_rooms_pilgrimage_group` ON `chat_rooms` (`pilgrimage`, `group`)',
      ]
      app.save(chatRooms)
    } catch {
      /* ignore */
    }
  },
)
