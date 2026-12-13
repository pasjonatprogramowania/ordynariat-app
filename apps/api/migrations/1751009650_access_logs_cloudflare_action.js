// Dodaje akcję audytową `update_cloudflare_ai_config` do selecta `access_logs.action` (ADR-0080, #482).
migrate(
  (app) => {
    const accessLogs = app.findCollectionByNameOrId('access_logs')
    const action = accessLogs.fields.getByName('action')
    const values = [...(action.values || [])]
    if (values.indexOf('update_cloudflare_ai_config') === -1) {
      values.push('update_cloudflare_ai_config')
    }
    action.values = values
    app.save(accessLogs)
  },
  (app) => {
    const accessLogs = app.findCollectionByNameOrId('access_logs')
    const action = accessLogs.fields.getByName('action')
    action.values = (action.values || []).filter((v) => v !== 'update_cloudflare_ai_config')
    app.save(accessLogs)
  },
)
