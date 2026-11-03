// Kontakty i dokumenty pielgrzymki (ADR-0028).
//
// `people` (książka kontaktów) istnieje od migracji 1751001600, ale była
// widoczna wyłącznie dla administracji. Pielgrzym przypisany do pielgrzymki
// potrzebuje kontaktów opiekunów - dostaje odczyt, bez prawa zapisu.
//
// `pilgrimage_documents` to nowa kolekcja dokumentów (PDF-y i linki), które
// mogą się różnić między pielgrzymkami. Odczyt: przypisany pielgrzym i
// administracja właściwej pielgrzymki; zapis: administracja.
//
// Reguły są zgodne z ADR-0026 (zakres pielgrzymki); anonim nie widzi ani
// kontaktów, ani dokumentów.
const SUPER = '@request.auth.is_superadmin = true'
const ADMIN_OF = (field) => `(@request.auth.role = "admin" && ${field} = @request.auth.assigned_pilgrimage)`
const USER_OF = (field) => `(@request.auth.role = "user" && ${field} = @request.auth.assigned_pilgrimage)`
const ADMIN_WRITE = (field) => `${SUPER} || ${ADMIN_OF(field)}`
const READ = `${SUPER} || ${ADMIN_OF('pilgrimage')} || ${USER_OF('pilgrimage')}`

const collectionExists = (app, name) => {
  try {
    app.findCollectionByNameOrId(name)
    return true
  } catch {
    return false
  }
}

const withTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}

migrate(
  (app) => {
    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')

    // --- people: odczyt dla przypisanego pielgrzyma --------------------
    const people = app.findCollectionByNameOrId('people')
    people.listRule = READ
    people.viewRule = READ
    people.createRule = ADMIN_WRITE('pilgrimage')
    people.updateRule = ADMIN_WRITE('pilgrimage')
    people.deleteRule = ADMIN_WRITE('pilgrimage')
    app.save(people)

    // --- pilgrimage_documents -----------------------------------------
    if (!collectionExists(app, 'pilgrimage_documents')) {
      const documents = new Collection({
        type: 'base',
        name: 'pilgrimage_documents',
        listRule: READ,
        viewRule: READ,
        createRule: ADMIN_WRITE('pilgrimage'),
        updateRule: ADMIN_WRITE('pilgrimage'),
        deleteRule: ADMIN_WRITE('pilgrimage'),
      })
      documents.fields.add(
        new RelationField({
          name: 'pilgrimage',
          required: true,
          minSelect: 1,
          maxSelect: 1,
          cascadeDelete: false,
          collectionId: pilgrimages.id,
        }),
      )
      documents.fields.add(new TextField({ name: 'name', required: true, max: 200 }))
      documents.fields.add(new TextField({ name: 'description', required: false, max: 1000 }))
      documents.fields.add(new TextField({ name: 'file_url', required: false, max: 1000 }))
      documents.fields.add(new NumberField({ name: 'sort_order', required: false }))
      documents.fields.add(new BoolField({ name: 'is_published', required: false }))
      documents.indexes = [
        'CREATE INDEX `idx_pilgrimage_documents_pilgrimage` ON `pilgrimage_documents` (`pilgrimage`)',
      ]
      withTimestamps(documents)
      app.save(documents)
    }
  },
  (app) => {
    // Rollback: usunięcie kolekcji dokumentów i przywrócenie odczytu
    // kontaktów wyłącznie administracji.
    try {
      const documents = app.findCollectionByNameOrId('pilgrimage_documents')
      app.delete(documents)
    } catch {
      // kolekcja mogła nie powstać
    }
    const people = app.findCollectionByNameOrId('people')
    const adminOnly = '@request.auth.role = "admin"'
    people.listRule = adminOnly
    people.viewRule = adminOnly
    people.createRule = adminOnly
    people.updateRule = adminOnly
    people.deleteRule = adminOnly
    app.save(people)
  },
)
