// Konto demo pielgrzyma (ADR-0029): odczyt `drive_links`, `recording_categories` i `recordings`
// dla wszystkich opublikowanych pielgrzymek (`demo_all_pilgrimages = true`).
// Zapis pozostaje zamknięty — konto demo nigdy niczego nie tworzy ani nie zmienia.
const SUPER = '@request.auth.is_superadmin = true'
const USERS = '@request.auth.collectionName = "users"'
const WORKER = '@request.auth.collectionName = "media_worker"'
const DEMO = '@request.auth.demo_all_pilgrimages = true'

const ADMIN_DRIVE = '(@request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage)'
const GUARDIAN_DRIVE =
  '(@request.auth.role = "opiekun" && @request.auth.guardian_group != "" && pilgrimage = @request.auth.assigned_pilgrimage && (groups:length = 0 || groups.id ?= @request.auth.guardian_group))'
const PILGRIM_DRIVE =
  '(@request.auth.role = "user" && pilgrimage = @request.auth.assigned_pilgrimage && (groups:length = 0 || (@collection.participants:p.pilgrimage ?= pilgrimage && @collection.participants:p.group ?= groups.id && @collection.participants:p.user ?= @request.auth.id && (@collection.participants:p.status ?= "pending" || @collection.participants:p.status ?= "confirmed" || @collection.participants:p.status ?= "waitlist"))))'
const DEMO_DRIVE = `(${DEMO} && pilgrimage.status = "published" && (groups:length = 0 || (@collection.participants:dp.pilgrimage ?= pilgrimage && @collection.participants:dp.group ?= groups.id && @collection.participants:dp.user ?= @request.auth.id && (@collection.participants:dp.status ?= "pending" || @collection.participants:dp.status ?= "confirmed" || @collection.participants:dp.status ?= "waitlist"))))`

const DRIVE_READ_BASE = `${SUPER} || ${ADMIN_DRIVE} || ${GUARDIAN_DRIVE} || ${PILGRIM_DRIVE}`
const DRIVE_READ_WITH_DEMO = `${DRIVE_READ_BASE} || ${DEMO_DRIVE}`

const ADMIN_REC = (field) =>
  `(@request.auth.role = "admin" && @request.auth.assigned_pilgrimage != "" && ${field} = @request.auth.assigned_pilgrimage)`

const CAT_READ_BASE = `${SUPER} || ${ADMIN_REC('pilgrimage')} || (${USERS} && (pilgrimage = "" || pilgrimage = @request.auth.assigned_pilgrimage))`
const CAT_READ_WITH_DEMO = `${CAT_READ_BASE} || (${DEMO} && (pilgrimage = "" || pilgrimage.status = "published"))`

const REC_READ_BASE = `${SUPER} || ${ADMIN_REC('category.pilgrimage')} || (${USERS} && status = "ready" && (category.pilgrimage = "" || category.pilgrimage = @request.auth.assigned_pilgrimage)) || ${WORKER}`
const REC_READ_WITH_DEMO = `${REC_READ_BASE} || (${DEMO} && status = "ready" && (category.pilgrimage = "" || category.pilgrimage.status = "published"))`

migrate(
  (app) => {
    const driveLinks = app.findCollectionByNameOrId('drive_links')
    driveLinks.listRule = DRIVE_READ_WITH_DEMO
    driveLinks.viewRule = DRIVE_READ_WITH_DEMO
    app.save(driveLinks)

    const categories = app.findCollectionByNameOrId('recording_categories')
    categories.listRule = CAT_READ_WITH_DEMO
    categories.viewRule = CAT_READ_WITH_DEMO
    app.save(categories)

    const recordings = app.findCollectionByNameOrId('recordings')
    recordings.listRule = REC_READ_WITH_DEMO
    recordings.viewRule = REC_READ_WITH_DEMO
    app.save(recordings)
  },
  (app) => {
    const driveLinks = app.findCollectionByNameOrId('drive_links')
    driveLinks.listRule = DRIVE_READ_BASE
    driveLinks.viewRule = DRIVE_READ_BASE
    app.save(driveLinks)

    const categories = app.findCollectionByNameOrId('recording_categories')
    categories.listRule = CAT_READ_BASE
    categories.viewRule = CAT_READ_BASE
    app.save(categories)

    const recordings = app.findCollectionByNameOrId('recordings')
    recordings.listRule = REC_READ_BASE
    recordings.viewRule = REC_READ_BASE
    app.save(recordings)
  },
)
