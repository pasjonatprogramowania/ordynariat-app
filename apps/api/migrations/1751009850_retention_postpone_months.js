// Lekka retencja (ADR-0085, #507): `pilgrimages.retention_months` oznacza teraz
// przesunięcie czystki w miesiącach ponad `end_date + 14 dni` (0 = standard).
// Wymagane pole liczbowe w PocketBase odrzuca 0, więc zdejmujemy `required`
// i zerujemy stare wartości (dawny domyślny okres 12 miesięcy z panelu).
migrate(
  (app) => {
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    const field = pilgrimages.fields.getByName('retention_months')
    field.required = false
    app.save(pilgrimages)
    app.db().newQuery('UPDATE pilgrimages SET retention_months = 0').execute()
  },
  (app) => {
    app.db().newQuery('UPDATE pilgrimages SET retention_months = 12 WHERE retention_months = 0').execute()
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    const field = pilgrimages.fields.getByName('retention_months')
    field.required = true
    app.save(pilgrimages)
  },
)
