// ADR-0060 / #720: odzyskiwanie wielowarstwowego klucza E2E czatu.
// `chat_key_backups` dostaje kopie klucza opakowane hasłem/passkeyem oraz pola
// zarządzane wyłącznie przez serwer (wersja KEK, licznik nieudanych prób,
// blokada), a `chat_device_pairings` obsługuje parowanie nowego urządzenia
// kodem weryfikacyjnym (tworzenie/modyfikacja tylko przez dedykowane hooki).
// Migracja jest odwracalna: `down` usuwa nowe pola i kolekcję, przywraca reguły.
//
// UWAGA (PB 0.40.5): puste `@request.auth.id` pasuje do `?=` na pustej relacji,
// dlatego każda reguła zaczyna się od `@request.auth.id != ""`.
//
// Pola zarządzane serwerem blokujemy w regułach `:isset = false` - klient nie
// może ich ustawić nawet przy zapisie własnej kopii klucza.

const AUTH = '@request.auth.id != ""'
const OWN = `${AUTH} && user = @request.auth.id`

// Pola, które wypełnia wyłącznie backend (hooki odzyskiwania klucza).
const SERVER_MANAGED = ['auto_blob', 'kek_version', 'failed_unseal_attempts', 'unseal_locked_until']
const SERVER_ONLY = SERVER_MANAGED.map((name) => `@request.body.${name}:isset = false`).join(' && ')

const withTimestamps = (collection) => {
  collection.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
  collection.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
  return collection
}

migrate(
  (app) => {
    const users = app.findCollectionByNameOrId('users')

    // --- rozszerzenie kopii klucza o warstwy odzyskiwania ---------------------
    const backups = app.findCollectionByNameOrId('chat_key_backups')
    backups.fields.add(new TextField({ name: 'auto_blob', required: false, max: 8000 }))
    backups.fields.add(new TextField({ name: 'passkey_blob', required: false, max: 8000 }))
    backups.fields.add(new TextField({ name: 'passkey_credential_id', required: false, max: 512 }))
    backups.fields.add(new BoolField({ name: 'auto_recovery_enabled', required: false }))
    backups.fields.add(new NumberField({ name: 'kek_version', required: false, min: 0, onlyInt: true }))
    backups.fields.add(
      new NumberField({ name: 'failed_unseal_attempts', required: false, min: 0, onlyInt: true }),
    )
    backups.fields.add(new DateField({ name: 'unseal_locked_until', required: false }))
    backups.listRule = OWN
    backups.viewRule = OWN
    backups.createRule = `${AUTH} && @request.body.user = @request.auth.id && ${SERVER_ONLY}`
    backups.updateRule = `${OWN} && @request.body.user:isset = false && ${SERVER_ONLY}`
    backups.deleteRule = OWN
    app.save(backups)

    // --- parowanie nowego urządzenia (tylko odczyt/usunięcie właściciela) -----
    const pairings = new Collection({
      type: 'base',
      name: 'chat_device_pairings',
      listRule: OWN,
      viewRule: OWN,
      // Wiersze tworzy i domyka wyłącznie backend (hooki parowania).
      createRule: null,
      updateRule: null,
      deleteRule: OWN,
    })
    pairings.fields.add(
      new RelationField({
        name: 'user',
        required: true,
        minSelect: 1,
        maxSelect: 1,
        cascadeDelete: true,
        collectionId: users.id,
      }),
    )
    pairings.fields.add(new TextField({ name: 'ephemeral_pub', required: true, max: 200 }))
    pairings.fields.add(new TextField({ name: 'verify_code', required: true, max: 16 }))
    pairings.fields.add(new TextField({ name: 'wrapped_payload', required: false, max: 8000 }))
    pairings.fields.add(
      new SelectField({
        name: 'status',
        required: true,
        maxSelect: 1,
        values: ['pending', 'completed', 'consumed', 'expired'],
      }),
    )
    pairings.fields.add(new DateField({ name: 'expires_at', required: true }))
    withTimestamps(pairings)
    pairings.indexes = [
      'CREATE INDEX `idx_chat_device_pairings_expires` ON `chat_device_pairings` (`expires_at`)',
      'CREATE INDEX `idx_chat_device_pairings_user` ON `chat_device_pairings` (`user`)',
    ]
    app.save(pairings)
  },
  (app) => {
    app.delete(app.findCollectionByNameOrId('chat_device_pairings'))

    const backups = app.findCollectionByNameOrId('chat_key_backups')
    for (const name of [
      'auto_blob',
      'passkey_blob',
      'passkey_credential_id',
      'auto_recovery_enabled',
      'kek_version',
      'failed_unseal_attempts',
      'unseal_locked_until',
    ]) {
      backups.fields.removeByName(name)
    }
    backups.createRule = `${AUTH} && @request.body.user = @request.auth.id`
    backups.updateRule = `${OWN} && @request.body.user:isset = false`
    app.save(backups)
  },
)
