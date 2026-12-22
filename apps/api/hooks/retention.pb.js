// Retencja (ADR-0085): dane pielgrzymki znikają `end_date + 14 dni`, bez
// karencji i bez raportu; logi dostępu i kolejka e-maili rotują po 14 dniach.
//
// Logika żyje w `hooks/lib/retention.js` (CommonJS), bo w JSVM PocketBase
// deklaracje z góry pliku hooka nie są widoczne w callbackach. Moduł jest
// współdzielony przez cron i ręczne uruchomienie:
//   POST /api/ordynariat/retention/run            -> podgląd zakresu
//   POST /api/ordynariat/retention/run?execute=1  -> czystka (gdy RETENTION_EXECUTE=true)
console.log('HOOKLOAD retention.pb.js')

$app.cron().add('retention-daily', '0 3 * * *', () => {
  try {
    const retention = require(__hooks + '/lib/retention.js')
    const execute = String($os.getenv('RETENTION_EXECUTE') || 'false').toLowerCase() === 'true'
    const result = retention.runRetention({ execute: execute, actorId: 'cron' })
    let chatOutboxDeleted = 0
    let pushOutboxDeleted = 0
    let chatPinsDeleted = 0
    let chatPairingsDeleted = 0
    try {
      chatOutboxDeleted = retention.cleanupChatPushOutbox ? retention.cleanupChatPushOutbox(Date.now()) : 0
    } catch (_e) {
      chatOutboxDeleted = 0
    }
    try {
      pushOutboxDeleted = retention.cleanupPushOutbox ? retention.cleanupPushOutbox(Date.now()) : 0
    } catch (_e) {
      pushOutboxDeleted = 0
    }
    try {
      chatPinsDeleted = retention.cleanupExpiredChatPins ? retention.cleanupExpiredChatPins(Date.now()) : 0
    } catch (_e) {
      chatPinsDeleted = 0
    }
    try {
      chatPairingsDeleted = retention.cleanupExpiredChatDevicePairings
        ? retention.cleanupExpiredChatDevicePairings(Date.now())
        : 0
    } catch (_e) {
      chatPairingsDeleted = 0
    }
    console.log(
      'retention: rekordy=' +
        result.recordCount +
        ' usunieto=' +
        result.executed.total +
        ' chatOutbox=' +
        chatOutboxDeleted +
        ' pushOutbox=' +
        pushOutboxDeleted +
        ' chatPins=' +
        chatPinsDeleted +
        ' chatPairings=' +
        chatPairingsDeleted,
    )
  } catch (err) {
    console.log('retention: zadanie nieudane: ' + (err && err.message ? err.message : 'blad'))
  }
})

routerAdd('POST', '/api/ordynariat/retention/run', (e) => {
  let allowed = false
  let actorId = ''
  try {
    let isSU = false
    try {
      if (typeof e.hasSuperuserAuth === 'function') isSU = !!e.hasSuperuserAuth()
    } catch (err) {}
    const info = e.requestInfo()
    if (!isSU && info && typeof info.hasSuperuserAuth === 'function') {
      isSU = !!info.hasSuperuserAuth()
    }
    if (isSU) {
      allowed = true
      actorId = 'superuser'
    } else if (e.auth) {
      actorId = String(e.auth.id || '')
      // Retencja jest globalna i nieodwracalna - tylko superadministrator
      // aplikacji, nie administrator pojedynczej pielgrzymki.
      allowed = e.auth.get('is_superadmin') === true
    }
  } catch (err) {
    allowed = false
  }
  if (!allowed) return e.noContent(403)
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
