// Issue #723: trasy parowania urządzeń QR w czacie E2E (zero-knowledge).
// Logika w lib/chatQrPairing.js - uchwyty PocketBase nie widzą funkcji z zakresu pliku,
// dlatego każde wywołanie wymaga require() wewnątrz callbacku.
console.log('HOOKLOAD chatQrPairing.pb.js')

// POST /api/ordynariat/chat/e2ee/pairings  { ephemeralPub }
routerAdd('POST', '/api/ordynariat/chat/e2ee/pairings', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.denialMessageFor($app, e.auth, 'chat'))
  var lib = require(__hooks + '/lib/chatQrPairing.js')
  e.response.header().set('Cache-Control', 'no-store')
  e.response.header().set('Pragma', 'no-cache')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {
    /* ignore */
  }
  var auth = e.auth || (info && info.auth) || null
  var body = (info && info.body) || {}
  var out = lib.handleCreatePairing({
    authId: auth ? String(auth.id || '') : '',
    ephemeralPub: body.ephemeralPub,
    app: $app,
    nowMs: Date.now(),
    generateCode: () => $security.randomStringWithAlphabet(4, '0123456789'),
  })
  return e.json(out.status, out.body)
})

// POST /api/ordynariat/chat/e2ee/pairings/{id}/approve  { verifyCode, wrappedPayload }
routerAdd('POST', '/api/ordynariat/chat/e2ee/pairings/{id}/approve', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.denialMessageFor($app, e.auth, 'chat'))
  var lib = require(__hooks + '/lib/chatQrPairing.js')
  e.response.header().set('Cache-Control', 'no-store')
  e.response.header().set('Pragma', 'no-cache')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {
    /* ignore */
  }
  var auth = e.auth || (info && info.auth) || null
  var body = (info && info.body) || {}
  var pairingId = ''
  try {
    pairingId = String(e.request.pathValue('id') || '').trim()
  } catch (_e) {
    /* ignore */
  }
  var out = lib.handleApprovePairing({
    authId: auth ? String(auth.id || '') : '',
    pairingId: pairingId,
    verifyCode: body.verifyCode,
    wrappedPayload: body.wrappedPayload,
    app: $app,
    nowMs: Date.now(),
    writeSecurityEvent: function (details) {
      try {
        var event = new Record($app.findCollectionByNameOrId('security_events'))
        event.set('type', 'incident')
        event.set('details', details)
        event.set('occurred_at', new Date().toISOString())
        $app.save(event)
      } catch (_e) {
        /* audyt nie blokuje parowania */
      }
    },
  })
  return e.json(out.status, out.body)
})

// POST /api/ordynariat/chat/e2ee/pairings/{id}/consume
routerAdd('POST', '/api/ordynariat/chat/e2ee/pairings/{id}/consume', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.denialMessageFor($app, e.auth, 'chat'))
  var lib = require(__hooks + '/lib/chatQrPairing.js')
  e.response.header().set('Cache-Control', 'no-store')
  e.response.header().set('Pragma', 'no-cache')
  var info = null
  try {
    info = e.requestInfo()
  } catch (_e) {
    /* ignore */
  }
  var auth = e.auth || (info && info.auth) || null
  var pairingId = ''
  try {
    pairingId = String(e.request.pathValue('id') || '').trim()
  } catch (_e) {
    /* ignore */
  }
  var out = lib.handleConsumePairing({
    authId: auth ? String(auth.id || '') : '',
    pairingId: pairingId,
    app: $app,
    nowMs: Date.now(),
  })
  return e.json(out.status, out.body)
})
