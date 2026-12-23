// ADR-0117 (#689): przełącznik czatu całej pielgrzymki.
// `pilgrimages.chat_disabled` domyślnie false; reguły dostępu bez zmian.
migrate(
  (app) => {
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    if (pilgrimages.fields.fieldNames().indexOf('chat_disabled') === -1) {
      pilgrimages.fields.add(new BoolField({ name: 'chat_disabled', required: false }))
    }
    app.save(pilgrimages)
  },
  (app) => {
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    if (pilgrimages.fields.fieldNames().indexOf('chat_disabled') !== -1) {
      pilgrimages.fields.removeByName('chat_disabled')
    }
    app.save(pilgrimages)
  },
)
