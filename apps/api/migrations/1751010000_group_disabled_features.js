// Flagi funkcji per grupa (ADR-0093, #470): `groups.disabled_features` to lista
// WYŁĄCZONYCH funkcji aplikacji pielgrzyma. Pusta lista = wszystko włączone.
// Wartości = APP_FEATURE_IDS z packages/shared/src/features.ts (id zakładek z navTabs).
// Zakładek rdzeniowych (plan, modlitwy, śpiewnik…) celowo nie ma na liście.
// Reguły `groups` bez zmian: zapis tylko superadmin/admin pielgrzymki.
const VALUES = ['asystent', 'msza', 'tlumacz', 'chat', 'nagrania', 'dysk', 'dokumenty']

migrate(
  (app) => {
    const groups = app.findCollectionByNameOrId('groups')
    if (!groups.fields.getByName('disabled_features')) {
      groups.fields.add(
        new SelectField({
          name: 'disabled_features',
          required: false,
          maxSelect: VALUES.length,
          values: VALUES,
        }),
      )
      app.save(groups)
    }
  },
  (app) => {
    const groups = app.findCollectionByNameOrId('groups')
    const field = groups.fields.getByName('disabled_features')
    if (field) {
      groups.fields.removeById(field.id)
      app.save(groups)
    }
  },
)
