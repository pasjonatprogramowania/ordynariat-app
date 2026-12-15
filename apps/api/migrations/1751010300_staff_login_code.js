// Dodaje akcję audytową `staff_login_code` do selecta `access_logs.action`
// (ADR-0097): wygenerowanie kodu logowania dla osoby przez personel panelu.
migrate(
  (app) => {
    const accessLogs = app.findCollectionByNameOrId('access_logs')
    const action = accessLogs.fields.getByName('action')
    const values = [...(action.values || [])]
    if (values.indexOf('staff_login_code') === -1) {
      values.push('staff_login_code')
    }
    action.values = values
    app.save(accessLogs)
  },
  (app) => {
    const accessLogs = app.findCollectionByNameOrId('access_logs')
    const action = accessLogs.fields.getByName('action')
    action.values = (action.values || []).filter((v) => v !== 'staff_login_code')
    app.save(accessLogs)
  },
)
