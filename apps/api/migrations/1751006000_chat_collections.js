// Czat pielgrzymki (ADR-0048): pokoje, wiadomości, reakcje, ankiety, push outbox.
// PocketBase 0.40.5. Reguły to filtry tekstowe — każda wymaga testu +/−.
// Członkostwo: uczestnik (participants.status != cancelled) w pielgrzymce/grupie,
// opiekun (guardian_group/assigned_pilgrimage), admin pielgrzymki. Demo bez wyjątku.

const withTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}

const SUPER = '@request.auth.is_superadmin = true'
const ADMIN_OF = (field) => `(@request.auth.role = "admin" && ${field} = @request.auth.assigned_pilgrimage)`

// Członkostwo: uproszczone reguły (denormalizacja pilgrimage/group na wiadomościach).
// UWAGA: reguły używają @collection.participants...?= i muszą mieć test integracyjny na PB 0.40.5.
const PARTICIPANT_PILGRIMAGE = (pilgrimageField) =>
  `@collection.participants.pilgrimage ?= ${pilgrimageField} && @collection.participants.user ?= @request.auth.id && @collection.participants.status != "cancelled"`
const PARTICIPANT_GROUP = (groupField) =>
  `@collection.participants.group ?= ${groupField} && @collection.participants.user ?= @request.auth.id && @collection.participants.status != "cancelled"`

const GUARDIAN_GROUP = (groupField, pilgrimageField) =>
  `(@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && ${groupField} != "" && @request.auth.guardian_group = ${groupField} && @request.auth.assigned_pilgrimage = ${pilgrimageField})`
const GUARDIAN_PILGRIMAGE = (pilgrimageField) =>
  `(@request.auth.role = "opiekun" && @request.auth.assigned_pilgrimage = ${pilgrimageField})`

const ROOM_READ =
  `${SUPER}` +
  ` || (group = "" && (${PARTICIPANT_PILGRIMAGE('pilgrimage')}))` +
  ` || (group != "" && (${PARTICIPANT_GROUP('group')}))` +
  ` || ${GUARDIAN_GROUP('group', 'pilgrimage')}` +
  ` || (group = "" && ${GUARDIAN_PILGRIMAGE('pilgrimage')})` +
  ` || ${ADMIN_OF('pilgrimage')}`

// Wiadomości mają denormalizowane pilgrimage/group — używamy ich dla prostszych reguł.
const MSG_READ =
  `${SUPER}` +
  ` || (group = "" && ${PARTICIPANT_PILGRIMAGE('pilgrimage')})` +
  ` || (group != "" && ${PARTICIPANT_GROUP('group')})` +
  ` || ${GUARDIAN_GROUP('group', 'pilgrimage')}` +
  ` || (group = "" && ${GUARDIAN_PILGRIMAGE('pilgrimage')})` +
  ` || ${ADMIN_OF('pilgrimage')}`

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    const groups = app.findCollectionByNameOrId('groups')

    // --- chat_rooms ------------------------------------------------------
    const chatRooms = new Collection({
      type: 'base',
      name: 'chat_rooms',
      listRule: ROOM_READ,
      viewRule: ROOM_READ,
      createRule: SUPER,
      updateRule: SUPER,
      deleteRule: SUPER,
    })
    chatRooms.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: pilgrimages.id,
      }),
    )
    chatRooms.fields.add(
      new RelationField({
        name: 'group',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: groups.id,
      }),
    )
    chatRooms.fields.add(new TextField({ name: 'name', required: true, max: 200 }))
    chatRooms.fields.add(new DateField({ name: 'last_message_at', required: false }))
    withTimestamps(chatRooms)
    chatRooms.indexes = [
      'CREATE INDEX `idx_chat_rooms_pilgrimage` ON `chat_rooms` (`pilgrimage`)',
      'CREATE INDEX `idx_chat_rooms_group` ON `chat_rooms` (`group`)',
      'CREATE UNIQUE INDEX `idx_chat_rooms_pilgrimage_group` ON `chat_rooms` (`pilgrimage`, `group`)',
    ]
    app.save(chatRooms)

    // --- chat_polls (przed messages — relation) --------------------------
    const chatPolls = new Collection({
      type: 'base',
      name: 'chat_polls',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    chatPolls.fields.add(
      new RelationField({
        name: 'room',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: chatRooms.id,
      }),
    )
    chatPolls.fields.add(
      new RelationField({
        name: 'author',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    chatPolls.fields.add(new TextField({ name: 'question', required: true, max: 300 }))
    chatPolls.fields.add(new JSONField({ name: 'options', required: true, maxSize: 10000 }))
    chatPolls.fields.add(new BoolField({ name: 'multi', required: false }))
    chatPolls.fields.add(new DateField({ name: 'closes_at', required: false }))
    withTimestamps(chatPolls)
    chatPolls.indexes = ['CREATE INDEX `idx_chat_polls_room` ON `chat_polls` (`room`)']
    app.save(chatPolls)

    // --- chat_messages ---------------------------------------------------
    const chatMessages = new Collection({
      type: 'base',
      name: 'chat_messages',
      listRule: MSG_READ,
      viewRule: MSG_READ,
      // create: musi być członkiem pokoju i autorem; szczegóły waliduje hook
      createRule: `@request.auth.id != ""`,
      updateRule: null, // edycja wyłączona w v1 (ADR-0048)
      deleteRule: `author = @request.auth.id || (@request.auth.role = "admin" && room.pilgrimage = @request.auth.assigned_pilgrimage) || ${SUPER}`,
    })
    chatMessages.fields.add(
      new RelationField({
        name: 'room',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: chatRooms.id,
      }),
    )
    chatMessages.fields.add(
      new RelationField({
        name: 'author',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    chatMessages.fields.add(new TextField({ name: 'author_name', required: true, max: 120 }))
    chatMessages.fields.add(new TextField({ name: 'body', required: false, max: 4000 }))
    chatMessages.fields.add(
      new SelectField({
        name: 'type',
        required: true,
        maxSelect: 1,
        values: ['text', 'image', 'video', 'audio', 'file', 'poll'],
      }),
    )
    chatMessages.fields.add(
      new FileField({
        name: 'attachments',
        required: false,
        maxSelect: 10,
        maxSize: 52428800, // 50 MB — limity per typ egzekwuje hook
        mimeTypes: [],
      }),
    )
    chatMessages.fields.add(new JSONField({ name: 'link_urls', required: false, maxSize: 10000 }))
    chatMessages.fields.add(
      new RelationField({
        name: 'poll',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: chatPolls.id,
      }),
    )
    // Denormalizacja na potrzeby reguł i filtrowania (ustawia hook).
    chatMessages.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: pilgrimages.id,
      }),
    )
    chatMessages.fields.add(
      new RelationField({
        name: 'group',
        required: false,
        minSelect: 0,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: groups.id,
      }),
    )
    withTimestamps(chatMessages)
    chatMessages.indexes = [
      'CREATE INDEX `idx_chat_messages_room_created` ON `chat_messages` (`room`, `created`)',
      'CREATE INDEX `idx_chat_messages_pilgrimage` ON `chat_messages` (`pilgrimage`)',
      'CREATE INDEX `idx_chat_messages_author` ON `chat_messages` (`author`)',
    ]
    app.save(chatMessages)

    // Uzupełnij reguły polls po utworzeniu messages (zależność cykliczna logiczna — reguły proste).
    const pollsCol = app.findCollectionByNameOrId('chat_polls')
    const pollRead =
      `${SUPER}` +
      ` || (room.group = "" && ${PARTICIPANT_PILGRIMAGE('room.pilgrimage')})` +
      ` || (room.group != "" && ${PARTICIPANT_GROUP('room.group')})` +
      ` || ${GUARDIAN_GROUP('room.group', 'room.pilgrimage')}` +
      ` || (room.group = "" && ${GUARDIAN_PILGRIMAGE('room.pilgrimage')})` +
      ` || ${ADMIN_OF('room.pilgrimage')}`
    pollsCol.listRule = pollRead
    pollsCol.viewRule = pollRead
    pollsCol.createRule = `@request.auth.id != ""`
    pollsCol.updateRule = null
    pollsCol.deleteRule = `${SUPER}`
    app.save(pollsCol)

    // --- chat_reactions --------------------------------------------------
    const MSG_READ_MSG =
      `${SUPER}` +
      ` || (message.group = "" && @collection.participants.pilgrimage ?= message.pilgrimage && @collection.participants.user ?= @request.auth.id && @collection.participants.status != "cancelled")` +
      ` || (message.group != "" && @collection.participants.group ?= message.group && @collection.participants.user ?= @request.auth.id && @collection.participants.status != "cancelled")` +
      ` || (@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && message.group != "" && @request.auth.guardian_group = message.group && @request.auth.assigned_pilgrimage = message.pilgrimage)` +
      ` || (@request.auth.role = "opiekun" && message.group = "" && @request.auth.assigned_pilgrimage = message.pilgrimage)` +
      ` || (@request.auth.role = "admin" && message.pilgrimage = @request.auth.assigned_pilgrimage)`
    const chatReactions = new Collection({
      type: 'base',
      name: 'chat_reactions',
      listRule: MSG_READ_MSG,
      viewRule: MSG_READ_MSG,
      createRule: `@request.auth.id != "" && user = @request.auth.id`,
      updateRule: null,
      deleteRule: `user = @request.auth.id || ${SUPER}`,
    })
    chatReactions.fields.add(
      new RelationField({
        name: 'message',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: chatMessages.id,
      }),
    )
    chatReactions.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    chatReactions.fields.add(new TextField({ name: 'emoji', required: true, max: 32 }))
    withTimestamps(chatReactions)
    chatReactions.indexes = [
      'CREATE INDEX `idx_chat_reactions_message` ON `chat_reactions` (`message`)',
      'CREATE UNIQUE INDEX `idx_chat_reactions_unique` ON `chat_reactions` (`message`, `user`, `emoji`)',
    ]
    app.save(chatReactions)

    // --- chat_poll_votes -------------------------------------------------
    const chatPollVotes = new Collection({
      type: 'base',
      name: 'chat_poll_votes',
      listRule: pollRead.replace(/room\./g, 'poll.room.'),
      viewRule: pollRead.replace(/room\./g, 'poll.room.'),
      createRule: `@request.auth.id != "" && user = @request.auth.id`,
      updateRule: null,
      deleteRule: `user = @request.auth.id || ${SUPER}`,
    })
    chatPollVotes.fields.add(
      new RelationField({
        name: 'poll',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: chatPolls.id,
      }),
    )
    chatPollVotes.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    chatPollVotes.fields.add(new TextField({ name: 'option_id', required: true, max: 64 }))
    withTimestamps(chatPollVotes)
    chatPollVotes.indexes = [
      'CREATE INDEX `idx_chat_poll_votes_poll` ON `chat_poll_votes` (`poll`)',
      'CREATE INDEX `idx_chat_poll_votes_poll_user` ON `chat_poll_votes` (`poll`, `user`)',
    ]
    app.save(chatPollVotes)

    // --- chat_push_outbox ------------------------------------------------
    const workerRule = '@request.auth.collectionName = "push_worker"'
    const chatPushOutbox = new Collection({
      type: 'base',
      name: 'chat_push_outbox',
      listRule: workerRule,
      viewRule: workerRule,
      createRule: null,
      updateRule: workerRule,
      deleteRule: workerRule,
    })
    chatPushOutbox.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: users.id,
      }),
    )
    chatPushOutbox.fields.add(
      new RelationField({
        name: 'room',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: chatRooms.id,
      }),
    )
    chatPushOutbox.fields.add(new TextField({ name: 'title', required: true, max: 200 }))
    chatPushOutbox.fields.add(new TextField({ name: 'body', required: true, max: 500 }))
    chatPushOutbox.fields.add(new TextField({ name: 'url', required: true, max: 300 }))
    chatPushOutbox.fields.add(new NumberField({ name: 'attempts', required: false }))
    chatPushOutbox.fields.add(new TextField({ name: 'last_error', required: false, max: 1000 }))
    chatPushOutbox.fields.add(new DateField({ name: 'sent_at', required: false }))
    withTimestamps(chatPushOutbox)
    chatPushOutbox.indexes = [
      'CREATE INDEX `idx_chat_push_outbox_pending` ON `chat_push_outbox` (`sent_at`, `created`)',
      'CREATE INDEX `idx_chat_push_outbox_user` ON `chat_push_outbox` (`user`)',
    ]
    app.save(chatPushOutbox)

    // --- backfill: pokój pielgrzymki + pokój grupy dla istniejących danych
    try {
      const roomCol = app.findCollectionByNameOrId('chat_rooms')
      const pgs = app.findRecordsByFilter('pilgrimages', '1=1', '', 0, 0)
      for (const pg of pgs) {
        const existing = app.findRecordsByFilter(
          'chat_rooms',
          `pilgrimage = "${pg.id}" && group = ""`,
          '',
          1,
          0,
        )
        if (!existing || existing.length === 0) {
          const room = new Record(roomCol, {
            pilgrimage: pg.id,
            group: '',
            name: String(pg.get('name') || 'Czat pielgrzymki'),
          })
          app.save(room)
        }
      }
      const grs = app.findRecordsByFilter('groups', '1=1', '', 0, 0)
      for (const gr of grs) {
        const pgId = String(gr.get('pilgrimage') || '')
        if (!pgId) continue
        const existing = app.findRecordsByFilter(
          'chat_rooms',
          `pilgrimage = "${pgId}" && group = "${gr.id}"`,
          '',
          1,
          0,
        )
        if (!existing || existing.length === 0) {
          const room = new Record(roomCol, {
            pilgrimage: pgId,
            group: gr.id,
            name: String(gr.get('name') || 'Czat grupy'),
          })
          app.save(room)
        }
      }
    } catch {
      // backfill best-effort — hooki dobija przy kolejnych zapisach
    }
  },
  (app) => {
    for (const name of [
      'chat_push_outbox',
      'chat_poll_votes',
      'chat_reactions',
      'chat_messages',
      'chat_polls',
      'chat_rooms',
    ]) {
      try {
        const c = app.findCollectionByNameOrId(name)
        app.delete(c)
      } catch {
        // brak kolekcji — pomin
      }
    }
  },
)
