// Opiekun grupy jako relacja do uczestnika (ADR-0041):
// `groups.leader_participant` (opcjonalna relacja do `participants`, max 1,
// bez cascade delete). Stare kolumny tekstowe `leader_name`/`leader_phone`
// ZOSTAJĄ (zakaz kasowania danych) - UI ich nie zapisuje, służą jako fallback
// przy wyświetlaniu, gdy brak linku.
migrate(
  (app) => {
    const groups = app.findCollectionByNameOrId('groups')
    const participants = app.findCollectionByNameOrId('participants')
    if (groups.fields.fieldNames().indexOf('leader_participant') === -1) {
      groups.fields.add(
        new RelationField({
          name: 'leader_participant',
          required: false,
          minSelect: 0,
          maxSelect: 1,
          cascadeDelete: false,
          collectionId: participants.id,
        }),
      )
    }
    app.save(groups)
  },
  (app) => {
    const groups = app.findCollectionByNameOrId('groups')
    if (groups.fields.fieldNames().indexOf('leader_participant') !== -1) {
      groups.fields.removeByName('leader_participant')
    }
    app.save(groups)
  },
)
