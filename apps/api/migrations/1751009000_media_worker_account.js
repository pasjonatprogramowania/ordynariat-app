// Nagrania (ADR-0069): dedykowane konto techniczne `media_worker` dla procesu
// konwersji (wzorem `push_worker`, S-09). Worker nie jest superuserem; ma
// wyłącznie reguły z kolekcji nagrań (migracje 1751009200/1751009300).
// Rekord konta zakłada entrypoint API z PB_MEDIA_WORKER_EMAIL/PASSWORD
// (apps/api/seed/worker.mjs); hasła nie ma w migracji ani w repo.
migrate(
  (app) => {
    const worker = new Collection({
      type: 'auth',
      name: 'media_worker',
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
    worker.authAlert.enabled = false
    app.save(worker)
  },
  (app) => {
    const worker = app.findCollectionByNameOrId('media_worker')
    app.delete(worker)
  },
)
