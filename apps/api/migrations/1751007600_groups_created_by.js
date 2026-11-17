// ADR-0053: twórca podgrupy w czacie.
// `groups.created_by` (id konta) pozwala opiekunowi zarządzać czatem grupy,
// którą sam założył z czatu - obok dotychczasowego `guardian_group`.
migrate(
  (app) => {
    const groups = app.findCollectionByNameOrId('groups')
    if (groups.fields.fieldNames().indexOf('created_by') === -1) {
      groups.fields.add(new TextField({ name: 'created_by', required: false, max: 36 }))
    }
    app.save(groups)
  },
  (app) => {
    const groups = app.findCollectionByNameOrId('groups')
    if (groups.fields.fieldNames().indexOf('created_by') !== -1) {
      groups.fields.removeByName('created_by')
    }
    app.save(groups)
  },
)
