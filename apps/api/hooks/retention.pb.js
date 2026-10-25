// R-03: retencja danych - raport PRZED usunięciem i 30 dni karencji.
//
// Logika żyje w `hooks/lib/retention.js` (CommonJS), bo w JSVM PocketBase
// deklaracje z góry pliku hooka nie są widoczne w callbackach. Moduł jest
// współdzielony przez cron i ręczne uruchomienie:
//   POST /api/ordynariat/retention/run            -> tylko raport
//   POST /api/ordynariat/retention/run?execute=1  -> raport + egzekucja po karencji
console.log('HOOKLOAD retention.pb.js')

$app.cron().add('retention-daily', '0 3 * * *', () => {
  try {
    const retention = require(__hooks + '/lib/retention.js')
    const result = retention.runRetention({ execute: true, actorId: 'cron' })
    console.log(
      'retention: raport=' +
        (result.reportId || 'brak') +
        ' rekordy=' +
        result.recordCount +
        ' usunieto=' +
        result.executed.total,
    )
  } catch (err) {
    console.log('retention: zadanie nieudane: ' + (err && err.message ? err.message : 'blad'))
  }
})

routerAdd('POST', '/api/ordynariat/retention/run', (e) => {
  let isAdmin = false
  let actorId = ''
  try {
    const info = e.requestInfo()
    if (info && typeof info.hasSuperuserAuth === 'function' && info.hasSuperuserAuth()) {
      isAdmin = true
      actorId = 'superuser'
    } else if (e.auth) {
      actorId = String(e.auth.id || '')
      isAdmin = String(e.auth.get('role') || '') === 'admin'
    }
  } catch (err) {
    isAdmin = false
  }
  if (!isAdmin) return e.noContent(403)
  let execute = false
  try {
    const info = e.requestInfo()
    execute = String((info && info.query && info.query.execute) || '') === '1'
  } catch (err) {
    execute = false
  }
  try {
    const retention = require(__hooks + '/lib/retention.js')
    const result = retention.runRetention({ execute: execute, actorId: actorId || 'admin' })
    return e.json(200, result)
  } catch (err) {
    return e.json(500, { code: 'retention_failed' })
  }
})
