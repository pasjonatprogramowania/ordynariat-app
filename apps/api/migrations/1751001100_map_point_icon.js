// Migracja: opcjonalna własna ikona punktu mapy (nazwa MDI lub emoji).
//
// Pole `icon` pozwala organizatorowi wybrać ikonę spoza mapy kategorii.
// Puste = aplikacja używa ikony kategorii.
migrate(
  (app) => {
    const points = app.findCollectionByNameOrId('map_points')
    if (points.fields.fieldNames().indexOf('icon') === -1) {
      points.fields.add(new TextField({ name: 'icon', required: false, max: 64 }))
    }
    app.save(points)
  },
  (app) => {
    const points = app.findCollectionByNameOrId('map_points')
    const field = points.fields.getByName('icon')
    if (field) points.fields.removeById(field.id)
    app.save(points)
  },
)
