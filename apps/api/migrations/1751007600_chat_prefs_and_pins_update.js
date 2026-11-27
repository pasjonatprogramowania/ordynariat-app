// ADR-0055: foldery i kolory pokojow czatu per uzytkownik (`chat_room_prefs`) oraz edycja przypiec przez opiekuna (`chat_pins.updateRule`).
const SUPER = '@request.auth.is_superadmin = true'
const GUARDIAN_PIN_COND =
  '(room_type != "direct" && @request.auth.role = "opiekun" && @request.auth.guardian_group != "" && group = @request.auth.guardian_group && @request.auth.assigned_pilgrimage = pilgrimage)'

const PRIOR_PINS_UPDATE_RULE = `author = @request.auth.id || (room_type != "direct" && @request.auth.role = "admin" && pilgrimage = @request.auth.assigned_pilgrimage) || (room_type != "direct" && ${SUPER})`

const NEXT_PINS_UPDATE_RULE = `${PRIOR_PINS_UPDATE_RULE} || ${GUARDIAN_PIN_COND}`

migrate(
  (app) => {
    const prefs = app.findCollectionByNameOrId('chat_room_prefs')
    if (!prefs.fields.getByName('folder')) {
      prefs.fields.add(new TextField({ name: 'folder', required: false, max: 60 }))
    }
    if (!prefs.fields.getByName('color')) {
      prefs.fields.add(new TextField({ name: 'color', required: false, max: 24 }))
    }
    app.save(prefs)

    const pins = app.findCollectionByNameOrId('chat_pins')
    pins.updateRule = NEXT_PINS_UPDATE_RULE
    app.save(pins)
  },
  (app) => {
    try {
      const prefs = app.findCollectionByNameOrId('chat_room_prefs')
      for (const name of ['folder', 'color']) {
        const f = prefs.fields.getByName(name)
        if (f) prefs.fields.removeById(f.id)
      }
      app.save(prefs)
    } catch {
      /* ignore */
    }
    try {
      const pins = app.findCollectionByNameOrId('chat_pins')
      pins.updateRule = PRIOR_PINS_UPDATE_RULE
      app.save(pins)
    } catch {
      /* ignore */
    }
  },
)
