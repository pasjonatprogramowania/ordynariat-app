// Publiczny odczyt śpiewnika i modlitw (ADR-0027).
//
// `songs` i `prayers` nie zawierają danych osobowych, a pielgrzymi korzystają
// z nich przed zalogowaniem. Odczyt dostają wszyscy (także anonim), ale tylko
// dla opublikowanej pielgrzymki i rekordu, który przechodzi bramkę publikacji
// (ADR-0018). Zapis pozostaje dla superadministratora i administratora
// właściwej pielgrzymki. Pozostałe kolekcje treści zostają bez zmian (ADR-0026).
const SUPER = '@request.auth.is_superadmin = true'
const ADMIN_OF = (field) => `(@request.auth.role = "admin" && ${field} = @request.auth.assigned_pilgrimage)`
const USER_OF = (field) => `(@request.auth.role = "user" && ${field} = @request.auth.assigned_pilgrimage)`
const ADMIN_WRITE = (field) => `${SUPER} || ${ADMIN_OF(field)}`

const PROVENANCE_GATE = [
  'is_published = true',
  'source_name != ""',
  'source_url != ""',
  'source_accessed_at != ""',
  'verified_at != ""',
  'verified_by != ""',
].join(' && ')

const PUBLIC_RULE = `${SUPER} || ${ADMIN_OF('pilgrimage')} || (pilgrimage.status = "published" && ${PROVENANCE_GATE})`
const SCOPED_RULE = `${SUPER} || ${ADMIN_OF('pilgrimage')} || (${USER_OF('pilgrimage')} && pilgrimage.status = "published" && ${PROVENANCE_GATE})`

migrate(
  (app) => {
    for (const name of ['songs', 'prayers']) {
      const collection = app.findCollectionByNameOrId(name)
      collection.listRule = PUBLIC_RULE
      collection.viewRule = PUBLIC_RULE
      collection.createRule = ADMIN_WRITE('pilgrimage')
      collection.updateRule = ADMIN_WRITE('pilgrimage')
      collection.deleteRule = ADMIN_WRITE('pilgrimage')
      app.save(collection)
    }
  },
  (app) => {
    // Rollback przywraca odczyt wyłącznie zalogowanym, przypisanym kontom.
    for (const name of ['songs', 'prayers']) {
      const collection = app.findCollectionByNameOrId(name)
      collection.listRule = SCOPED_RULE
      collection.viewRule = SCOPED_RULE
      app.save(collection)
    }
  },
)
