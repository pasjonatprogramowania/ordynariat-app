// ADR-0105 (#583): tłumacz dokumentów (`tlumacz`) i asystent AI (`asystent`) usunięte z aplikacji,
// więc znikają z wartości `groups.disabled_features` (ADR-0093). `msza` zostaje.
// up: najpierw czyści rekordy grup (inaczej zapis pola z nowymi wartościami by się nie powiódł),
// potem zawęża listę wartości. down: przywraca listę wartości; usuniętych flag nie odtwarza
// (funkcji i tak nie ma w aplikacji).
const REMOVED = ['asystent', 'tlumacz']
const VALUES_BEFORE = ['asystent', 'msza', 'tlumacz', 'chat', 'nagrania', 'dysk', 'dokumenty']
const VALUES_AFTER = ['msza', 'chat', 'nagrania', 'dysk', 'dokumenty']

const setValues = (app, values) => {
  const groups = app.findCollectionByNameOrId('groups')
  const field = groups.fields.getByName('disabled_features')
  if (!field) return
  field.values = values
  field.maxSelect = values.length
  app.save(groups)
}

migrate(
  (app) => {
    for (const record of app.findAllRecords('groups')) {
      const current = record.getStringSlice('disabled_features')
      const kept = current.filter((value) => !REMOVED.includes(value))
      if (kept.length === current.length) continue
      record.set('disabled_features', kept)
      app.save(record)
    }
    setValues(app, VALUES_AFTER)
  },
  (app) => {
    setValues(app, VALUES_BEFORE)
  },
)
