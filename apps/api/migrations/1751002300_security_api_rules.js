// Hardening API po audycie (S-02..S-06, ADR-0035):
// - konta tworzy wyłącznie hook OTP i superuser (createRule = null),
// - self-delete konta jest wyłączony,
// - `file_url` dokumentów przyjmuje tylko https/http albo ścieżkę względną,
// - `map_points.icon` przyjmuje nazwę MDI albo bezpieczny tekst/emoji,
// - szkice dokumentów nie są widoczne dla pielgrzyma,
// - wnioski RODO i zdarzenia systemowe nie przeciekają między pielgrzymkami.
const SUPER = '@request.auth.is_superadmin = true'
const ADMIN = '@request.auth.role = "admin"'
const ADMIN_OF = (field) => `(@request.auth.role = "admin" && ${field} = @request.auth.assigned_pilgrimage)`
const USER_OF = (field) => `(@request.auth.role = "user" && ${field} = @request.auth.assigned_pilgrimage)`
const DEMO = '@request.auth.demo_all_pilgrimages = true'

// Pusta wartość nie podlega wzorcowi (pole opcjonalne). Ścieżka względna musi
// zaczynać się od pojedynczego `/` - `//host` i `/\host` to obejścia schematu.
const FILE_URL_PATTERN = '^(https?://[^\\s\\\\]+|/[^/\\s\\\\][^\\s\\\\]*)$'
// `mdi-*` trafia do atrybutu class bez escapowania, więc tylko bezpieczne znaki.
// Inne wartości (emoji, tekst) są escapowane przez klienta, ale nadal nie mogą
// zawierać metaznaków HTML.
const ICON_PATTERN = '^(mdi-[a-z0-9-]{1,59}|[^<>"\'&\\\\\\s]{1,64})$'

const DATA_REQUEST_ADMIN = `${ADMIN} && @request.auth.assigned_pilgrimage != "" && user.assigned_pilgrimage = @request.auth.assigned_pilgrimage`

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const adminVisible = `${ADMIN} && @request.auth.assigned_pilgrimage != "" && is_superadmin != true`
    users.createRule = null
    users.deleteRule = `${SUPER} || (${adminVisible} && role != "admin" && assigned_pilgrimage = @request.auth.assigned_pilgrimage)`
    app.save(users)

    const documents = app.findCollectionByNameOrId('pilgrimage_documents')
    const fileUrl = documents.fields.getByName('file_url')
    if (fileUrl) fileUrl.pattern = FILE_URL_PATTERN
    documents.listRule = `${SUPER} || ${ADMIN_OF('pilgrimage')} || (${USER_OF('pilgrimage')} && is_published = true) || (${DEMO} && pilgrimage.status = "published" && is_published = true)`
    documents.viewRule = documents.listRule
    app.save(documents)

    const mapPoints = app.findCollectionByNameOrId('map_points')
    const icon = mapPoints.fields.getByName('icon')
    if (icon) icon.pattern = ICON_PATTERN
    app.save(mapPoints)

    const dataRequests = app.findCollectionByNameOrId('data_requests')
    dataRequests.listRule = `${SUPER} || (${DATA_REQUEST_ADMIN})`
    dataRequests.viewRule = `${SUPER} || user = @request.auth.id || (${DATA_REQUEST_ADMIN})`
    dataRequests.updateRule = dataRequests.listRule
    app.save(dataRequests)

    // Zdarzenia bezpieczeństwa i raporty retencji nie mają relacji do
    // pielgrzymki - widzi je wyłącznie superadministrator.
    const securityEvents = app.findCollectionByNameOrId('security_events')
    securityEvents.listRule = SUPER
    securityEvents.viewRule = SUPER
    app.save(securityEvents)

    const retentionReports = app.findCollectionByNameOrId('retention_reports')
    retentionReports.listRule = SUPER
    retentionReports.viewRule = SUPER
    retentionReports.updateRule = SUPER
    app.save(retentionReports)

    const accessLogs = app.findCollectionByNameOrId('access_logs')
    const action = accessLogs.fields.getByName('action')
    const actions = [...(action.values || [])]
    if (actions.indexOf('delete_user') === -1) actions.push('delete_user')
    action.values = actions
    app.save(accessLogs)
  },
  (app) => {
    const users = app.findCollectionByNameOrId('users')
    const adminVisible = `${ADMIN} && @request.auth.assigned_pilgrimage != "" && is_superadmin != true`
    users.createRule = ''
    users.deleteRule = `${SUPER} || id = @request.auth.id || (${adminVisible} && role != "admin" && assigned_pilgrimage = @request.auth.assigned_pilgrimage)`
    app.save(users)

    const documents = app.findCollectionByNameOrId('pilgrimage_documents')
    const fileUrl = documents.fields.getByName('file_url')
    if (fileUrl) fileUrl.pattern = ''
    documents.listRule = `${SUPER} || ${ADMIN_OF('pilgrimage')} || ${USER_OF('pilgrimage')} || (${DEMO} && pilgrimage.status = "published" && is_published = true)`
    documents.viewRule = documents.listRule
    app.save(documents)

    const mapPoints = app.findCollectionByNameOrId('map_points')
    const icon = mapPoints.fields.getByName('icon')
    if (icon) icon.pattern = ''
    app.save(mapPoints)

    const dataRequests = app.findCollectionByNameOrId('data_requests')
    dataRequests.listRule = '@request.auth.role = "admin"'
    dataRequests.viewRule = '@request.auth.role = "admin" || user = @request.auth.id'
    dataRequests.updateRule = '@request.auth.role = "admin"'
    app.save(dataRequests)

    const securityEvents = app.findCollectionByNameOrId('security_events')
    securityEvents.listRule = '@request.auth.role = "admin"'
    securityEvents.viewRule = '@request.auth.role = "admin"'
    app.save(securityEvents)

    const retentionReports = app.findCollectionByNameOrId('retention_reports')
    retentionReports.listRule = '@request.auth.role = "admin"'
    retentionReports.viewRule = '@request.auth.role = "admin"'
    retentionReports.updateRule = '@request.auth.role = "admin"'
    app.save(retentionReports)

    const accessLogs = app.findCollectionByNameOrId('access_logs')
    const action = accessLogs.fields.getByName('action')
    action.values = (action.values || []).filter((value) => value !== 'delete_user')
    app.save(accessLogs)
  },
)
