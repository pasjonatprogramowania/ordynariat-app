// H-03: token QR nie moze trafic do uczestnika przez surowa kolekcje.
//
// `chat_attendance_checks` czytaja wscystcy uczestnicy pielgrzymki (regula
// listRule z `@collection.participants...`), a rekord zawieral pole `qr_token`.
// Udowod skanu byl wiec widoczny w `/api/collections/chat_attendance_checks/records`
// i kazdy mogl potwierdzic swoja obecnosc skradzionym kodem.
//
// Rozdzielamy token do osobnej kolekcji `chat_attendance_tokens`, ktora czyta
// tylko sztab (tworca sprawdzenia, admin pielgrzymki, opiekun swojej grupy).
// Token przepada z `chat_attendance_checks` razem z danymi (migracja kopiuje
// wartosci do nowej kolekcji, wiec wydrukowane kody nadal dzialaja).
const SUPER = '@request.auth.is_superadmin = true'
const CREATOR = 'check.created_by = @request.auth.id'
const ADMIN_OF = '(@request.auth.role = "admin" && check.pilgrimage = @request.auth.assigned_pilgrimage)'
const GUARDIAN_OF =
  '(@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && room.group = @request.auth.guardian_group)'
const TOKEN_READ = `@request.auth.id != "" && (${SUPER} || ${CREATOR} || ${ADMIN_OF} || ${GUARDIAN_OF})`

migrate(
  (app) => {
    const checks = app.findCollectionByNameOrId('chat_attendance_checks')
    const rooms = app.findCollectionByNameOrId('chat_rooms')
    const users = app.findCollectionByNameOrId('users')

    const tokens = new Collection({
      type: 'base',
      name: 'chat_attendance_tokens',
      listRule: TOKEN_READ,
      viewRule: TOKEN_READ,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    tokens.fields.add(
      new RelationField({
        name: 'check',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: checks.id,
      }),
    )
    tokens.fields.add(
      new RelationField({
        name: 'room',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: rooms.id,
      }),
    )
    tokens.fields.add(
      new RelationField({
        name: 'created_by',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: users.id,
      }),
    )
    tokens.fields.add(new TextField({ name: 'token', required: true, max: 64 }))
    tokens.indexes = [
      'CREATE UNIQUE INDEX `idx_chat_attendance_tokens_check` ON `chat_attendance_tokens` (`check`)',
    ]
    tokens.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
    tokens.fields.add(new AutodateField({ name: 'updated', onCreate: false, onUpdate: true }))
    app.save(tokens)

    // Przeniesienie istniejacych tokenow do nowej kolekcji.
    const oldField = checks.fields.getByName('qr_token')
    const records = app.findRecordsByFilter('chat_attendance_checks', '', '', 0, 0)
    for (const record of records) {
      const value = String(record.get('qr_token') || '')
      if (!value) continue
      const token = new Record(tokens, {
        check: String(record.get('id') || ''),
        room: String(record.get('room') || ''),
        created_by: String(record.get('created_by') || ''),
        token: value,
      })
      app.save(token)
    }
    if (oldField) {
      checks.fields.removeById(oldField.id)
      app.save(checks)
    }
  },
  (app) => {
    const checks = app.findCollectionByNameOrId('chat_attendance_checks')
    const tokens = app.findCollectionByNameOrId('chat_attendance_tokens')
    if (tokens) {
      const records = app.findRecordsByFilter('chat_attendance_tokens', '', '', 0, 0)
      for (const record of records) {
        const value = String(record.get('token') || '')
        const checkId = String(record.get('check') || '')
        if (!value || !checkId) continue
        try {
          const check = app.findRecordById('chat_attendance_checks', checkId)
          check.set('qr_token', value)
          app.save(check)
        } catch {
          /* check mógł zniknąć */
        }
      }
      app.delete(tokens)
    }
    if (!checks.fields.getByName('qr_token')) {
      checks.fields.add(new TextField({ name: 'qr_token', required: false, max: 64 }))
      app.save(checks)
    }
  },
)
