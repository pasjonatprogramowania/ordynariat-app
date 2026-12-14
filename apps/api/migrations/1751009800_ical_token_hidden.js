// #254: token feedu iCal nie może wychodzić przez REST kolekcji `pilgrimages`.
// Pole ukryte (hidden) widzi tylko superuser PocketBase; hook icalFeed.pb.js
// czyta je przez $app i wydaje adres feedu wyłącznie przez
// GET /api/ordynariat/ical/link/{id} (wymaga uwierzytelnienia i dostępu).
migrate(
  (app) => {
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    pilgrimages.fields.getByName('ical_token').hidden = true
    app.save(pilgrimages)
  },
  (app) => {
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    pilgrimages.fields.getByName('ical_token').hidden = false
    app.save(pilgrimages)
  },
)
