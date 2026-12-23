// #765 (ADR-0125, zgoda właściciela 2026-12-23): usunięcie kolekcji ai_provider_settings.
// `up` usuwa kolekcję RAZEM Z DANYMI, w tym z zapisanym tokenem Cloudflare. Nic jej już nie czyta.
// `down` odtwarza wyłącznie schemat z 1751009600 (pola, indeks, reguły deny-all) - bez danych.
migrate(
  (app) => {
    const settings = app.findCollectionByNameOrId('ai_provider_settings')
    app.delete(settings)
  },
  (app) => {
    const settings = new Collection({
      type: 'base',
      name: 'ai_provider_settings',
      listRule: null,
      viewRule: null,
      createRule: null,
      updateRule: null,
      deleteRule: null,
    })
    settings.fields.add(new TextField({ name: 'provider', required: true, max: 64 }))
    settings.fields.add(new BoolField({ name: 'enabled', required: false }))
    settings.fields.add(new TextField({ name: 'account_id', required: false, max: 128 }))
    settings.fields.add(new TextField({ name: 'api_token_enc', required: false, max: 4000, hidden: true }))
    settings.fields.add(new TextField({ name: 'api_token_mask', required: false, max: 128 }))
    settings.fields.add(new TextField({ name: 'chat_model', required: false, max: 200 }))
    settings.fields.add(new TextField({ name: 'chat_fallback_model', required: false, max: 200 }))
    settings.fields.add(new TextField({ name: 'stt_model', required: false, max: 200 }))
    settings.fields.add(new TextField({ name: 'ocr_model', required: false, max: 200 }))
    settings.fields.add(new TextField({ name: 'updated_by', required: false, max: 64 }))
    settings.fields.add(new AutodateField({ name: 'created', onCreate: true, onUpdate: false }))
    settings.fields.add(new AutodateField({ name: 'updated', onCreate: true, onUpdate: true }))
    settings.indexes = [
      'CREATE UNIQUE INDEX `idx_ai_provider_settings_provider` ON `ai_provider_settings` (`provider`)',
    ]
    app.save(settings)
  },
)
