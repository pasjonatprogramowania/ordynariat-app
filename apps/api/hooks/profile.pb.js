// Profil pielgrzyma: edycja wyłącznie własnych pól `name` i `phone`.
//
// Reguła `users.updateRule` jest pusta (zmiany tylko przez panel admina), więc
// użytkownik nie może sam zmienić roli ani innych pól. Endpoint przyjmuje
// wyłącznie whitelistę i zapisuje rekord zalogowanego użytkownika.
routerAdd('POST', '/api/ordynariat/profile', (e) => {
  const normStr = (v) => (v === null || v === undefined ? '' : String(v))
  let user = null
  let body = {}
  try {
    const ri = e.requestInfo()
    user = e.auth || (ri && ri.auth) || null
    body = (ri && ri.body) || {}
  } catch (err) {
    user = null
  }
  if (!user || !user.id) return e.noContent(401)

  try {
    const record = $app.findRecordById('users', normStr(user.id))
    if (typeof body.name === 'string') record.set('name', body.name.trim().slice(0, 120))
    if (typeof body.phone === 'string') record.set('phone', body.phone.trim().slice(0, 40))
    $app.save(record)
    return e.json(200, {
      id: record.id,
      name: record.getString('name'),
      phone: record.getString('phone'),
    })
  } catch (err) {
    return e.json(500, { code: 'profile_save_failed' })
  }
})
