// S-09: dedykowane konto techniczne workera push zamiast superusera.
// - kolekcja auth `push_worker` (bez dostępu CRUD z API; tylko logowanie),
// - `push_outbox`: odczyt i aktualizacja wyłącznie dla push_worker,
// - `push_subscriptions`: worker widzi i usuwa martwe subskrypcje.
// Rekord konta zakłada entrypoint API z PB_WORKER_EMAIL/PB_WORKER_PASSWORD
// (apps/api/seed/worker.mjs); hasła nie ma w migracji ani w repo.
const WORKER = '@request.auth.collectionName = "push_worker"'
const OWNER = '@request.auth.id != "" && user = @request.auth.id'
const SCOPE =
  '(pilgrimage = "" || pilgrimage = @request.auth.assigned_pilgrimage || @request.auth.is_superadmin = true || @request.auth.demo_all_pilgrimages = true)'

migrate(
  (app) => {
    let worker
    try {
      worker = app.findCollectionByNameOrId('push_worker')
    } catch {
      worker = new Collection({
        type: 'auth',
        name: 'push_worker',
        listRule: null,
        viewRule: null,
        createRule: null,
        updateRule: null,
        deleteRule: null,
        authRule: '',
      })
      worker.passwordAuth.enabled = true
      worker.passwordAuth.identityFields = ['email']
      worker.otp.enabled = false
      // Worker loguje się z jednego hosta — alerty o nowej lokalizacji to szum.
      worker.authAlert.enabled = false
    }
    app.save(worker)

    const outbox = app.findCollectionByNameOrId('push_outbox')
    outbox.listRule = WORKER
    outbox.viewRule = WORKER
    outbox.updateRule = WORKER
    app.save(outbox)

    const push = app.findCollectionByNameOrId('push_subscriptions')
    push.listRule = `${WORKER} || (${OWNER})`
    push.viewRule = `${WORKER} || (${OWNER})`
    push.createRule = `${OWNER} && ${SCOPE}`
    push.updateRule = `${OWNER} && ${SCOPE}`
    push.deleteRule = `${WORKER} || (${OWNER})`
    app.save(push)
  },
  (app) => {
    const push = app.findCollectionByNameOrId('push_subscriptions')
    push.listRule = OWNER
    push.viewRule = OWNER
    push.createRule = `${OWNER} && ${SCOPE}`
    push.updateRule = `${OWNER} && ${SCOPE}`
    push.deleteRule = OWNER
    app.save(push)

    const outbox = app.findCollectionByNameOrId('push_outbox')
    outbox.listRule = null
    outbox.viewRule = null
    outbox.updateRule = null
    app.save(outbox)

    try {
      app.delete(app.findCollectionByNameOrId('push_worker'))
    } catch {
      // Kolekcja już nie istnieje — nie ma czego cofać.
    }
  },
)
