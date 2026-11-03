// Konto demo pielgrzyma widzi wszystkie opublikowane pielgrzymki (ADR-0029).
//
// Pole `users.demo_all_pilgrimages` ustawia wyłącznie hook demo-login dla
// `demo@user.pl`. Reguły ODCZYTU dostają gałąź demo (tylko opublikowane
// pielgrzymki i opublikowane treści); reguły zapisu pozostają bez zmian,
// żeby konto demo nie mogło niczego edytować.
const SUPER = '@request.auth.is_superadmin = true'
const DEMO = '@request.auth.demo_all_pilgrimages = true'
const ADMIN_OF = (field) => `(@request.auth.role = "admin" && ${field} = @request.auth.assigned_pilgrimage)`
const USER_OF = (field) => `(@request.auth.role = "user" && ${field} = @request.auth.assigned_pilgrimage)`
const ADMIN_WRITE = (field) => `${SUPER} || ${ADMIN_OF(field)}`

const contentRead = (gate) =>
  `${SUPER} || ${ADMIN_OF('pilgrimage')} || (${USER_OF('pilgrimage')} && pilgrimage.status = "published" && ${gate}) || (${DEMO} && pilgrimage.status = "published" && ${gate})`

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    if (users.fields.fieldNames().indexOf('demo_all_pilgrimages') === -1) {
      users.fields.add(new BoolField({ name: 'demo_all_pilgrimages', required: false }))
    }
    app.save(users)

    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    pilgrimages.listRule = `${SUPER} || id = @request.auth.assigned_pilgrimage || (${DEMO} && status = "published")`
    pilgrimages.viewRule = pilgrimages.listRule
    app.save(pilgrimages)

    for (const name of ['plan_days', 'map_points', 'news']) {
      const collection = app.findCollectionByNameOrId(name)
      collection.listRule = contentRead('is_published = true')
      collection.viewRule = collection.listRule
      app.save(collection)
    }

    // `groups` nie ma pola `is_published`, a reguła z literałem `&& true`
    // była odrzucana przez walidację PocketBase w migracji 1751001700.
    // Ustawiamy poprawną regułę zakresową razem z gałęzią demo.
    const groups = app.findCollectionByNameOrId('groups')
    groups.listRule = `${SUPER} || ${ADMIN_OF('pilgrimage')} || (${USER_OF('pilgrimage')} && pilgrimage.status = "published") || (${DEMO} && pilgrimage.status = "published")`
    groups.viewRule = groups.listRule
    groups.createRule = ADMIN_WRITE('pilgrimage')
    groups.updateRule = ADMIN_WRITE('pilgrimage')
    groups.deleteRule = ADMIN_WRITE('pilgrimage')
    app.save(groups)

    const events = app.findCollectionByNameOrId('events')
    events.listRule = contentRead('day.is_published = true')
    events.viewRule = events.listRule
    app.save(events)

    for (const name of ['people', 'pilgrimage_documents']) {
      const collection = app.findCollectionByNameOrId(name)
      const gate = name === 'pilgrimage_documents' ? ' && is_published = true' : ''
      collection.listRule = `${SUPER} || ${ADMIN_OF('pilgrimage')} || ${USER_OF('pilgrimage')} || (${DEMO} && pilgrimage.status = "published"${gate})`
      collection.viewRule = collection.listRule
      collection.createRule = ADMIN_WRITE('pilgrimage')
      collection.updateRule = ADMIN_WRITE('pilgrimage')
      collection.deleteRule = ADMIN_WRITE('pilgrimage')
      app.save(collection)
    }
  },
  (app) => {
    // Rollback: usuwa pole i przywraca reguły z migracji 1751002000.
    const users = app.findCollectionByNameOrId('users')
    if (users.fields.fieldNames().indexOf('demo_all_pilgrimages') !== -1) {
      users.fields.removeByName('demo_all_pilgrimages')
    }
    app.save(users)

    const pilgrimages = app.findCollectionByNameOrId('pilgrimages')
    pilgrimages.listRule = `${SUPER} || id = @request.auth.assigned_pilgrimage`
    pilgrimages.viewRule = pilgrimages.listRule
    app.save(pilgrimages)

    // `groups` przed tą migracją nie miało poprawnej reguły zakresowej
    // (zapis w 1751001700 był odrzucany przez PocketBase) - wracamy do
    // publicznej reguły z migracji 1751000400.
    const groups = app.findCollectionByNameOrId('groups')
    const groupsRule = 'pilgrimage.status = "published" || @request.auth.role = "admin"'
    groups.listRule = groupsRule
    groups.viewRule = groupsRule
    groups.createRule = '@request.auth.role = "admin"'
    groups.updateRule = '@request.auth.role = "admin"'
    groups.deleteRule = '@request.auth.role = "admin"'
    app.save(groups)

    for (const name of ['plan_days', 'map_points', 'news']) {
      const collection = app.findCollectionByNameOrId(name)
      collection.listRule = `${SUPER} || ${ADMIN_OF('pilgrimage')} || (${USER_OF('pilgrimage')} && pilgrimage.status = "published" && is_published = true)`
      collection.viewRule = collection.listRule
      app.save(collection)
    }

    const events = app.findCollectionByNameOrId('events')
    events.listRule = `${SUPER} || ${ADMIN_OF('pilgrimage')} || (${USER_OF('pilgrimage')} && pilgrimage.status = "published" && day.is_published = true)`
    events.viewRule = events.listRule
    app.save(events)

    for (const name of ['people', 'pilgrimage_documents']) {
      const collection = app.findCollectionByNameOrId(name)
      collection.listRule = `${SUPER} || ${ADMIN_OF('pilgrimage')} || ${USER_OF('pilgrimage')}`
      collection.viewRule = collection.listRule
      app.save(collection)
    }
  },
)
