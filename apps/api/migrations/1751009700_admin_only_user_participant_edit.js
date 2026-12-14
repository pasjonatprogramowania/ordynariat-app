// ADR-0085 (#495): wyłączenie samoobsługowej edycji rekordów `users` i `participants`.
// Edycja oraz usuwanie danych użytkownika i uczestnika przysługują wyłącznie
// administratorowi pielgrzymki oraz superadministratorowi.
const SUPER = '@request.auth.is_superadmin = true'
const ADMIN = '@request.auth.role = "admin"'

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const adminVisible = `${ADMIN} && @request.auth.assigned_pilgrimage != "" && is_superadmin != true`
    users.updateRule = `${SUPER} || (${adminVisible} && role != "admin" && (assigned_pilgrimage = @request.auth.assigned_pilgrimage || assigned_pilgrimage = ""))`
    app.save(users)

    const participants = app.findCollectionByNameOrId('participants')
    participants.updateRule = `${SUPER} || (${ADMIN} && pilgrimage = @request.auth.assigned_pilgrimage)`
    app.save(participants)
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const adminVisible = `${ADMIN} && @request.auth.assigned_pilgrimage != "" && is_superadmin != true`
    users.updateRule = `${SUPER} || id = @request.auth.id || (${adminVisible} && role != "admin" && (assigned_pilgrimage = @request.auth.assigned_pilgrimage || assigned_pilgrimage = ""))`
    app.save(users)

    const participants = app.findCollectionByNameOrId('participants')
    participants.updateRule = `${SUPER} || (${ADMIN} && pilgrimage = @request.auth.assigned_pilgrimage) || (@request.auth.id != "" && @request.auth.role = "user" && user = @request.auth.id && status != "cancelled")`
    app.save(participants)
  },
)
