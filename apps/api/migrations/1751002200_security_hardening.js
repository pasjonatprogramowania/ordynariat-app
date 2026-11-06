// Hardening po audycie (ADR-0030):
// - administrator pielgrzymki nie widzi ani nie zmienia kont superadminow
//   i innych adminow; e-mail/verified zostaja poza jego zasiegiem,
// - subskrypcja push musi wskazywac pielgrzymke uzytkownika,
// - PocketBase czyta adres klienta z X-Forwarded-For ustawianego przez Caddy.
const SUPER = '@request.auth.is_superadmin = true'
const ADMIN = '@request.auth.role = "admin"'

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const adminVisible = `${ADMIN} && @request.auth.assigned_pilgrimage != "" && is_superadmin != true`
    const userVisible = `${SUPER} || id = @request.auth.id || (${adminVisible} && (assigned_pilgrimage = @request.auth.assigned_pilgrimage || assigned_pilgrimage = ""))`
    users.listRule = userVisible
    users.viewRule = userVisible
    users.updateRule = `${SUPER} || id = @request.auth.id || (${adminVisible} && role != "admin" && (assigned_pilgrimage = @request.auth.assigned_pilgrimage || assigned_pilgrimage = ""))`
    users.deleteRule = `${SUPER} || id = @request.auth.id || (${adminVisible} && role != "admin" && assigned_pilgrimage = @request.auth.assigned_pilgrimage)`
    app.save(users)

    const push = app.findCollectionByNameOrId('push_subscriptions')
    const owner = '@request.auth.id != "" && user = @request.auth.id'
    const scope =
      '(pilgrimage = "" || pilgrimage = @request.auth.assigned_pilgrimage || @request.auth.is_superadmin = true || @request.auth.demo_all_pilgrimages = true)'
    push.listRule = owner
    push.viewRule = owner
    push.createRule = `${owner} && ${scope}`
    push.updateRule = `${owner} && ${scope}`
    push.deleteRule = owner
    app.save(push)

    const settings = app.settings()
    settings.trustedProxy = { headers: ['X-Forwarded-For'], useLeftmostIP: false }
    app.save(settings)
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    users.listRule = `${SUPER} || id = @request.auth.id || (${ADMIN} && (assigned_pilgrimage = @request.auth.assigned_pilgrimage || assigned_pilgrimage = ""))`
    users.viewRule = users.listRule
    users.updateRule = users.listRule
    users.deleteRule = `${SUPER} || (${ADMIN} && assigned_pilgrimage = @request.auth.assigned_pilgrimage)`
    app.save(users)

    const push = app.findCollectionByNameOrId('push_subscriptions')
    const owner = 'user = @request.auth.id'
    push.listRule = owner
    push.viewRule = owner
    push.createRule = owner
    push.updateRule = owner
    push.deleteRule = owner
    app.save(push)

    const settings = app.settings()
    settings.trustedProxy = { headers: [], useLeftmostIP: false }
    app.save(settings)
  },
)
