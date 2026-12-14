// S-07: serwerowe unieważnienie wszystkich aktywnych sesji użytkownika (rotacja tokenKey).
// Po wywołaniu POST /api/ordynariat/auth/logout-all wszystkie dotąd wydane tokeny JWT
// tego konta (na innych telefonach i kartach) natychmiast przestają działać (401).
console.log('HOOKLOAD sessionRevoke.pb.js')

routerAdd('POST', '/api/ordynariat/auth/logout-all', (e) => {
  try {
    e.response.header().set('Cache-Control', 'no-store')
  } catch (_err) {}

  let auth = null
  try {
    const info = e.requestInfo() || {}
    auth = e.auth || info.auth || null
  } catch (_err) {
    auth = null
  }
  if (!auth || !auth.id) return e.noContent(401)

  try {
    let collectionName = 'users'
    try {
      collectionName = String(auth.collection().name || 'users')
    } catch (_err) {
      collectionName = 'users'
    }
    const record = $app.findRecordById(collectionName, String(auth.id))
    record.refreshTokenKey()
    $app.save(record)
    return e.json(200, { ok: true })
  } catch (err) {
    return e.json(500, { code: 'logout_all_failed' })
  }
})
