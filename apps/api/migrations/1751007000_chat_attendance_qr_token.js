// Z-24: token kodu QR obecności - jeden kod na sprawdzenie, ważny dla wszystkich
// uczestników. Token trafia do wydrukowanego kodu QR i jest sprawdzany przy
// potwierdzeniu obecności, więc sam przycisk "odznacz" już nie wystarcza.
migrate(
  (app) => {
    const checks = app.findCollectionByNameOrId('chat_attendance_checks')
    if (!checks.fields.getByName('qr_token')) {
      checks.fields.add(new TextField({ name: 'qr_token', required: false, max: 64 }))
    }
    app.save(checks)

    // Sprawdzenia utworzone przed tą migracją też muszą mieć kod do wydrukowania.
    const records = app.findRecordsByFilter('chat_attendance_checks', '', '', 0, 0)
    for (const record of records) {
      if (String(record.getString('qr_token') || '') !== '') continue
      let token = ''
      while (token.length < 24) token += Math.random().toString(36).slice(2)
      record.set('qr_token', token.slice(0, 24))
      app.save(record)
    }
  },
  (app) => {
    const checks = app.findCollectionByNameOrId('chat_attendance_checks')
    const field = checks.fields.getByName('qr_token')
    if (field) checks.fields.removeById(field.id)
    app.save(checks)
  },
)
