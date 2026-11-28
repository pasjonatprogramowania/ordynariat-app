// Idempotencja zapisów offline: klucz z nagłówka X-Idempotency-Key jest
// zapisywany przed utworzeniem rekordu; ponowienie po utracie odpowiedzi
// zwraca 409, a klient kolejki traktuje je jako sukces (rekord już istnieje).
migrate(
  (app) => {
    const idempotency = new Collection({
      type: 'base',
      name: 'idempotency_keys',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    idempotency.fields.add(new TextField({ name: 'owner', required: true, max: 64 }))
    idempotency.fields.add(new TextField({ name: 'key', required: true, max: 200 }))
    idempotency.fields.add(new TextField({ name: 'collection', required: true, max: 80 }))
    idempotency.fields.add(new TextField({ name: 'record_id', required: false, max: 64 }))
    idempotency.fields.add(new AutodateField({ name: 'created', onCreate: true }))
    idempotency.indexes = [
      'CREATE UNIQUE INDEX `idx_idempotency_owner_key` ON `idempotency_keys` (`owner`, `collection`, `key`)',
      'CREATE INDEX `idx_idempotency_created` ON `idempotency_keys` (`created`)',
    ]
    app.save(idempotency)
  },
  (app) => {
    try {
      app.delete(app.findCollectionByNameOrId('idempotency_keys'))
    } catch {
      /* kolekcja mogła nie istnieć */
    }
  },
)
