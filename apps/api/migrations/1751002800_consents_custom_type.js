// Własny typ zgody (E3-14): `participants.consent_custom_type` (opcjonalny
// tekst, max 120). Zgoda `other` istnieje, gdy pole jest niepuste; puste
// znaczy brak zgody własnej. Bez nowej kolekcji (YAGNI) i bez zmiany reguł.
migrate(
  (app) => {
    const participants = app.findCollectionByNameOrId('participants')
    if (participants.fields.fieldNames().indexOf('consent_custom_type') === -1) {
      participants.fields.add(new TextField({ name: 'consent_custom_type', required: false, max: 120 }))
    }
    app.save(participants)
  },
  (app) => {
    const participants = app.findCollectionByNameOrId('participants')
    if (participants.fields.fieldNames().indexOf('consent_custom_type') !== -1) {
      participants.fields.removeByName('consent_custom_type')
    }
    app.save(participants)
  },
)
