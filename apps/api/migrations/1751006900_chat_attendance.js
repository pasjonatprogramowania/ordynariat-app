// Z-24: sprawdzanie obecności w czacie — checki i wpisy uczestników.
const SUPER = '@request.auth.is_superadmin = true'
const READ_CHECK = `@request.auth.id != "" && (${SUPER} || created_by = @request.auth.id || (@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) || (@collection.participants.pilgrimage ?= pilgrimage && @collection.participants.user ?= @request.auth.id))`
const READ_ENTRY = `@request.auth.id != "" && (${SUPER} || user = @request.auth.id || check.created_by = @request.auth.id || (@request.auth.role = "admin" && check.pilgrimage = @request.auth.assigned_pilgrimage))`

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    const rooms = app.findCollectionByNameOrId('chat_rooms')

    const checks = new Collection({
      type: 'base',
      name: 'chat_attendance_checks',
      listRule: READ_CHECK,
      viewRule: READ_CHECK,
      createRule: '@request.auth.id != ""',
      updateRule: null,
      deleteRule: null,
    })
    checks.fields.add(
      new RelationField({ name: 'pilgrimage', required: true, maxSelect: 1, collectionId: pilgrimages.id }),
    )
    checks.fields.add(
      new RelationField({
        name: 'room',
        required: true,
        maxSelect: 1,
        collectionId: rooms.id,
        cascadeDelete: true,
      }),
    )
    checks.fields.add(
      new RelationField({ name: 'created_by', required: true, maxSelect: 1, collectionId: users.id }),
    )
    checks.fields.add(new TextField({ name: 'title', required: true, max: 200 }))
    checks.fields.add(new DateField({ name: 'deadline', required: true }))
    checks.fields.add(
      new SelectField({ name: 'status', required: true, maxSelect: 1, values: ['open', 'closed'] }),
    )
    checks.fields.add(new TextField({ name: 'message', required: false, max: 40 }))
    checks.indexes = [
      'CREATE INDEX `idx_chat_attendance_checks_room` ON `chat_attendance_checks` (`room`)',
      'CREATE INDEX `idx_chat_attendance_checks_pilgrimage` ON `chat_attendance_checks` (`pilgrimage`)',
      'CREATE INDEX `idx_chat_attendance_checks_deadline` ON `chat_attendance_checks` (`deadline`)',
    ]
    app.save(checks)

    const entries = new Collection({
      type: 'base',
      name: 'chat_attendance_entries',
      listRule: READ_ENTRY,
      viewRule: READ_ENTRY,
      createRule: 'user = @request.auth.id',
      updateRule: 'user = @request.auth.id',
      deleteRule: null,
    })
    entries.fields.add(
      new RelationField({
        name: 'check',
        required: true,
        maxSelect: 1,
        collectionId: checks.id,
        cascadeDelete: true,
      }),
    )
    entries.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        maxSelect: 1,
        collectionId: users.id,
        cascadeDelete: true,
      }),
    )
    entries.fields.add(
      new SelectField({
        name: 'status',
        required: true,
        maxSelect: 1,
        values: ['pending', 'present', 'absent'],
      }),
    )
    entries.fields.add(new DateField({ name: 'confirmed_at', required: false }))
    entries.fields.add(
      new SelectField({ name: 'method', required: false, maxSelect: 1, values: ['qr', 'manual'] }),
    )
    entries.indexes = [
      'CREATE UNIQUE INDEX `idx_chat_attendance_entries_check_user` ON `chat_attendance_entries` (`check`, `user`)',
      'CREATE INDEX `idx_chat_attendance_entries_user` ON `chat_attendance_entries` (`user`)',
    ]
    app.save(entries)
  },
  (app) => {
    for (const name of ['chat_attendance_entries', 'chat_attendance_checks']) {
      try {
        app.delete(app.findCollectionByNameOrId(name))
      } catch {
        /* ignore */
      }
    }
  },
)
