// Konfiguracja opcjonalnego providera AI po stronie serwera (ADR-0080, #482).
// Kolekcja ma wyłącznie reguły deny-all (`null`): dostęp przez REST API klienta
// jest całkowicie zablokowany. Odczyt (maskowany) oraz zapis realizuje wyłącznie
// hook `cloudflareAi.pb.js` po sprawdzeniu roli `admin` / `is_superadmin`.
// Token API jest szyfrowany at-rest przez PocketBase (`$security.encrypt`).

const collectionExists = (app, name) => {
  try {
    app.findCollectionByNameOrId(name)
    return true
  } catch {
    return false
  }
}

migrate(
  (app) => {
    if (collectionExists(app, 'ai_provider_settings')) return
    const col = new Collection({
      type: 'base',
      name: 'ai_provider_settings',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    col.fields.add(new TextField({ name: 'provider', required: true, max: 64 }))
    col.fields.add(new BoolField({ name: 'enabled', required: false }))
    col.fields.add(new TextField({ name: 'account_id', required: false, max: 128 }))
    col.fields.add(new TextField({ name: 'api_token_enc', required: false, max: 4000, hidden: true }))
    col.fields.add(new TextField({ name: 'api_token_mask', required: false, max: 128 }))
    col.fields.add(new TextField({ name: 'chat_model', required: false, max: 200 }))
    col.fields.add(new TextField({ name: 'chat_fallback_model', required: false, max: 200 }))
    col.fields.add(new TextField({ name: 'stt_model', required: false, max: 200 }))
    col.fields.add(new TextField({ name: 'ocr_model', required: false, max: 200 }))
    col.fields.add(new TextField({ name: 'updated_by', required: false, max: 64 }))
    col.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
    col.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
    col.indexes = [
      'CREATE UNIQUE INDEX `idx_ai_provider_settings_provider` ON `ai_provider_settings` (`provider`)',
    ]
    app.save(col)
  },
  (app) => {
    if (collectionExists(app, 'ai_provider_settings')) {
      app.delete(app.findCollectionByNameOrId('ai_provider_settings'))
    }
  },
)
