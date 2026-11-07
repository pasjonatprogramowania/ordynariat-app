// Trasy mapy `map_routes` (ADR-0037): trasa łączy dwa punkty `map_points`
// (relacje `from`/`to`) w obrębie jednej pielgrzymki.
//
// Reguły dostępu odtworzone z `map_points` (migracje 1751000400, 1751001700,
// 1751002100; stan w `expected-schema.json`): superadmin i admin właściwej
// pielgrzymki widzą wszystko i zapisują; przypisany pielgrzym i konto demo
// widzą tylko opublikowane trasy przy opublikowanej pielgrzymce.
//
// Spójność `from != to` i przynależności obu punktów do pielgrzymki trasy
// pilnuje hook `apps/api/hooks/mapRoutesValidate.pb.js` (reguł API nie da
// się wyrazić porównaniem pól dwóch rekordów).
const SUPER = '@request.auth.is_superadmin = true'
const DEMO = '@request.auth.demo_all_pilgrimages = true'
const ADMIN_OF = (field) => `(@request.auth.role = "admin" && ${field} = @request.auth.assigned_pilgrimage)`
const USER_OF = (field) => `(@request.auth.role = "user" && ${field} = @request.auth.assigned_pilgrimage)`
const ADMIN_WRITE = (field) => `${SUPER} || ${ADMIN_OF(field)}`

const READ =
  `${SUPER} || ${ADMIN_OF('pilgrimage')} || ` +
  `(${USER_OF('pilgrimage')} && pilgrimage.status = "published" && is_published = true) || ` +
  `(${DEMO} && pilgrimage.status = "published" && is_published = true)`

const withTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}

migrate(
  (app) => {
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    const mapPoints = app.findCollectionByNameOrId('map_points')

    const routes = new Collection({
      type: 'base',
      name: 'map_routes',
      listRule: READ,
      viewRule: READ,
      createRule: ADMIN_WRITE('pilgrimage'),
      updateRule: ADMIN_WRITE('pilgrimage'),
      deleteRule: ADMIN_WRITE('pilgrimage'),
    })
    routes.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    routes.fields.add(new TextField({ name: 'name', required: true, max: 160 }))
    routes.fields.add(new TextField({ name: 'description', required: false, max: 1000 }))
    routes.fields.add(
      new RelationField({
        name: 'from',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: mapPoints.id,
      }),
    )
    routes.fields.add(
      new RelationField({
        name: 'to',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: mapPoints.id,
      }),
    )
    routes.fields.add(new BoolField({ name: 'is_published', required: false }))
    routes.fields.add(new NumberField({ name: 'sort_order', required: false }))
    routes.indexes = ['CREATE INDEX `idx_map_routes_pilgrimage` ON `map_routes` (`pilgrimage`)']
    withTimestamps(routes)
    app.save(routes)
  },
  (app) => {
    const routes = app.findCollectionByNameOrId('map_routes')
    app.delete(routes)
  },
)
