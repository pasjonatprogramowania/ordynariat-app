// Pola wojskowe zapisu na pielgrzymkę (formularz wojskowy):
// `participants.military_unit` (max 120), `participants.rank` (max 80),
// `participants.position` (max 120). Wszystkie opcjonalne na poziomie bazy
// (rekordy historyczne ich nie mają; wymagalność przy samodzielnym zapisie
// egzekwują schemat formularza i hook `participantsValidate.pb.js`).
// Istniejące kolumny (shirt_size, health_notes, kontakty alarmowe) ZOSTAJĄ.
migrate(
  (app) => {
    const participants = app.findCollectionByNameOrId('participants')
    const names = participants.fields.fieldNames()
    if (names.indexOf('military_unit') === -1) {
      participants.fields.add(new TextField({ name: 'military_unit', required: false, max: 120 }))
    }
    if (names.indexOf('rank') === -1) {
      participants.fields.add(new TextField({ name: 'rank', required: false, max: 80 }))
    }
    if (names.indexOf('position') === -1) {
      participants.fields.add(new TextField({ name: 'position', required: false, max: 120 }))
    }
    app.save(participants)
  },
  (app) => {
    const participants = app.findCollectionByNameOrId('participants')
    for (const name of ['position', 'rank', 'military_unit']) {
      if (participants.fields.fieldNames().indexOf(name) !== -1) {
        participants.fields.removeByName(name)
      }
    }
    app.save(participants)
  },
)
