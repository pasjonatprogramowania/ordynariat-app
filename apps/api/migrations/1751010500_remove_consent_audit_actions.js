// ADR-0099 (#577): rejestr zgód usunięty z panelu.
//
// `access_logs.action` traci wartości `export_consents` i `create_consent`:
// osobny eksport zgód i zgoda papierowa nie istnieją, więc nic ich nie zapisuje.
// Wierszy logów nie kasujemy - wygasną z retencją, a `down` przywraca słownik.
const REMOVED_ACTIONS = ['export_consents', 'create_consent']

migrate(
  (app) => {
    const accessLogs = app.findCollectionByNameOrId('access_logs')
    const action = accessLogs.fields.getByName('action')
    action.values = action.values.filter((value) => REMOVED_ACTIONS.indexOf(value) === -1)
    app.save(accessLogs)
  },
  (app) => {
    const accessLogs = app.findCollectionByNameOrId('access_logs')
    const action = accessLogs.fields.getByName('action')
    for (const value of REMOVED_ACTIONS) {
      if (action.values.indexOf(value) === -1) action.values.push(value)
    }
    app.save(accessLogs)
  },
)
