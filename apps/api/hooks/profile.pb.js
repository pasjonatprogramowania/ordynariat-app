// Profil administratora: edycja wyłącznie własnych pól `name` i `phone`.
//
// ADR-0085 (#495): samoobsługowa edycja danych zwykłego użytkownika oraz opiekuna
// została trwale wyłączona (`403`). Reguła `users.updateRule` nie dopuszcza zapisu
// przez `id = @request.auth.id`; endpoint obsługuje wyłącznie administratorów.
routerAdd('POST', '/api/ordynariat/profile', (e) => {
  const normStr = (v) => (v === null || v === undefined ? '' : String(v))
  let user = null
  let isSU = false
  let body = {}
  try {
    const ri = e.requestInfo()
    user = e.auth || (ri && ri.auth) || null
    body = (ri && ri.body) || {}
    if (typeof e.hasSuperuserAuth === 'function') isSU = !!e.hasSuperuserAuth()
  } catch (err) {
    user = null
  }
  if (!user || !user.id) return e.noContent(401)
  const role = normStr(user.get('role'))
  const isSuperadmin = user.get('is_superadmin') === true
  if (!isSU && role !== 'admin' && !isSuperadmin) return e.noContent(403)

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
