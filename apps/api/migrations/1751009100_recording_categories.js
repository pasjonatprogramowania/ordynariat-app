// Nagrania (ADR-0065): kategorie nagrań (np. stacje Drogi Krzyżowej).
// - `pilgrimage` puste = kategoria wspólna (zarządza nią superadmin);
// - pielgrzym czyta kategorie swojej pielgrzymki i wspólne, anonim nic;
// - admin zapisuje wyłącznie kategorie własnej pielgrzymki.
const SUPER = '@request.auth.is_superadmin = true'
const USERS = '@request.auth.collectionName = "users"'
const ADMIN_OF = (field) =>
  `(@request.auth.role = "admin" && @request.auth.assigned_pilgrimage != "" && ${field} = @request.auth.assigned_pilgrimage)`
const READ = `${SUPER} || ${ADMIN_OF('pilgrimage')} || (${USERS} && (pilgrimage = "" || pilgrimage = @request.auth.assigned_pilgrimage))`
const WRITE = `${SUPER} || ${ADMIN_OF('pilgrimage')}`

migrate(
  (app) => {
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    const categories = new Collection({
      type: 'base',
      name: 'recording_categories',
      listRule: READ,
      viewRule: READ,
      createRule: WRITE,
      updateRule: WRITE,
      deleteRule: WRITE,
    })
    categories.fields.add(
      new RelationField({
        name: 'pilgrimage',
        required: false,
        maxSelect: 1,
        cascadeDelete: false,
        collectionId: pilgrimages.id,
      }),
    )
    categories.fields.add(new TextField({ name: 'name', required: true, max: 200 }))
    categories.fields.add(new TextField({ name: 'description', required: false, max: 1000 }))
    categories.fields.add(new NumberField({ name: 'sort_order', required: false }))
    categories.indexes = [
      'CREATE INDEX `idx_recording_categories_pilgrimage` ON `recording_categories` (`pilgrimage`)',
    ]
    categories.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
    categories.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
    app.save(categories)
  },
  (app) => {
    const categories = app.findCollectionByNameOrId('recording_categories')
    app.delete(categories)
  },
)
