// Poprawka reguł po 1751001700: utwory i modlitwy zachowują bramkę
// proweniencji (ADR-0018). Wersja migracji 1751001700, która trafiła na
// istniejące bazy deweloperskie, nadpisała `songs`/`prayers` regułą bez
// warunków źródła i weryfikacji - ten plik przywraca pełną regułę wraz
// z zakresem pielgrzymki (ADR-0026). Na świeżej bazie jest idempotentny.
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

const PUBLIC_RULE = `${SUPER} || ${ADMIN_OF('pilgrimage')} || (${USER_OF('pilgrimage')} && pilgrimage.status = "published" && ${PROVENANCE_GATE})`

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
  // Rollback nie przywraca błędnej reguły: poprzednia migracja w wersji
  // z repozytorium ustawia już poprawną bramkę, więc stan bez tej poprawki
  // jest identyczny. Świadomie brak operacji zamiast regresji bezpieczeństwa.
  () => {},
)
