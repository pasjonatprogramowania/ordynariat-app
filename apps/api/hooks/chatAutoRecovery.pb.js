// Issue #718: backend automatycznego odzyskania dostępu do szyfrowanego czatu.
// Świeże OTP (5 min, jednorazowe) + twardy limit prób unseal (5) i blokada 15 min.
// Klucz odzyskiwania i blob nigdy nie trafiają do logów ani odpowiedzi.
//
// UWAGA JSVM (PB 0.40.5): deklaracje z poziomu pliku NIE są widoczne w callbackach -
// `require` i helpery muszą być wewnątrz każdego callbacku. Stan świeżych OTP trzymamy
// w `$app.store()` (wspólny dla runtime'ów JSVM), nie w `globalThis` (#655).
console.log('HOOKLOAD chatAutoRecovery.pb.js')

onRecordAuthRequest((e) => {
  const lib = require(__hooks + '/lib/chatAutoRecovery.js')
  let collectionName = ''
  let authId = ''
  let hasOtpId = false
  try {
    collectionName = e.collection ? String(e.collection.name || '') : ''
    const record = e.record
    authId = record ? String(record.id || '') : ''
    // requestInfo() wołamy RAZ - body może być strumieniem jednokrotnego odczytu.
    const info = e.requestInfo()
    const body = (info && info.body) || {}
    // O sposobie logowania mówi serwer (`authMethod`), nie treść żądania.
    hasOtpId = Boolean(body && body.otpId) && String(e.authMethod || '') === 'otp'
  } catch (err) {
    hasOtpId = false
  }
  e.next()
  try {
    if (collectionName === 'users' && hasOtpId && authId) {
      lib.recordFreshOtpAuth($app.store(), authId, Date.now())
    }
  } catch (err) {
    console.log('chat_auto_recovery_otp_track_failed')
  }
})

routerAdd('POST', '/api/ordynariat/chat/e2ee/auto-recovery/seal', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.denialMessageFor($app, e.auth, 'chat'))
  const lib = require(__hooks + '/lib/chatAutoRecovery.js')
  try {
    e.response.header().set('Cache-Control', 'no-store')
    e.response.header().set('Pragma', 'no-cache')
  } catch (err) {}
  let authId = ''
  let body = {}
  try {
    const info = e.requestInfo() || {}
    const auth = e.auth || info.auth
    authId = auth ? String(auth.id || '') : ''
    body = info.body || {}
  } catch (err) {}
  const res = lib.handleSeal({
    authId: authId,
    payload: body ? body.payload : '',
    recoveryKey: String($os.getenv('CHAT_E2EE_KEK_V1') || ''),
    app: $app,
    crypto: {
      hmac: function (text, key) {
        return $security.hs256(text, key)
      },
      encrypt: function (plain, key) {
        return $security.encrypt(plain, key)
      },
      decrypt: function (cipher, key) {
        return $security.decrypt(cipher, key)
      },
    },
  })
  return e.json(res.status, res.body)
})

routerAdd('POST', '/api/ordynariat/chat/e2ee/auto-recovery/unseal', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.denialMessageFor($app, e.auth, 'chat'))
  const lib = require(__hooks + '/lib/chatAutoRecovery.js')
  try {
    e.response.header().set('Cache-Control', 'no-store')
    e.response.header().set('Pragma', 'no-cache')
  } catch (err) {}
  // Helpery lokalnie - w JSVM nie są widoczne deklaracje z góry pliku.
  // access_logs.action to zamknięty enum, więc zdarzenia odzyskiwania zapisujemy
  // w security_events (type: 'incident') - bez PII, e-maila i sekretów.
  const writeAccessLog = (_userId, action) => {
    try {
      const record = new Record($app.findCollectionByNameOrId('security_events'), {
        type: 'incident',
        details: String(action || ''),
        count: 1,
        occurred_at: new Date().toISOString(),
      })
      $app.save(record)
    } catch (err) {
      console.log('security_event_write_failed')
    }
  }
  const sendAlertEmail = (email) => {
    try {
      const to = String(email || '').trim()
      if (!to) return
      const message = new MailerMessage({
        from: {
          address: String($os.getenv('MAIL_FROM') || $app.settings().meta.senderAddress || ''),
          name: String($app.settings().meta.senderName || 'Przewodnik Pielgrzyma'),
        },
        to: [{ address: to }],
        subject: 'Czat odblokowany na nowym urządzeniu',
        html:
          '<p>Odblokowano dostęp do szyfrowanego czatu na nowym urządzeniu. ' +
          'Jeśli to nie Ty, skontaktuj się z organizatorem pielgrzymki.</p>',
      })
      $app.newMailClient().send(message)
    } catch (err) {
      console.log('chat_auto_recovery_alert_failed')
    }
  }
  let authId = ''
  let userEmail = ''
  try {
    const info = e.requestInfo() || {}
    const auth = e.auth || info.auth
    if (auth) {
      authId = String(auth.id || '')
      userEmail = String(auth.get('email') || '')
    }
  } catch (err) {}
  const res = lib.handleUnseal({
    authId: authId,
    userEmail: userEmail,
    recoveryKey: String($os.getenv('CHAT_E2EE_KEK_V1') || ''),
    app: $app,
    freshOtpStore: $app.store(),
    nowMs: Date.now(),
    crypto: {
      hmac: function (text, key) {
        return $security.hs256(text, key)
      },
      encrypt: function (plain, key) {
        return $security.encrypt(plain, key)
      },
      decrypt: function (cipher, key) {
        return $security.decrypt(cipher, key)
      },
    },
    writeAccessLog: writeAccessLog,
    sendAlertEmail: sendAlertEmail,
  })
  return e.json(res.status, res.body)
})

routerAdd('DELETE', '/api/ordynariat/chat/e2ee/auto-recovery', (e) => {
  const groupFeatures = require(`${__hooks}/lib/groupFeatures.js`)
  if (groupFeatures.isFeatureBlocked($app, e.auth, 'chat'))
    throw new ForbiddenError(groupFeatures.denialMessageFor($app, e.auth, 'chat'))
  const lib = require(__hooks + '/lib/chatAutoRecovery.js')
  try {
    e.response.header().set('Cache-Control', 'no-store')
  } catch (err) {}
  let authId = ''
  try {
    const info = e.requestInfo() || {}
    const auth = e.auth || info.auth
    authId = auth ? String(auth.id || '') : ''
  } catch (err) {}
  const res = lib.handleDisable({ authId: authId, app: $app })
  return e.json(res.status, res.body)
})

// #743: reset tożsamości czatu zapisuje nowy `blob` kopii klucza. Stare warstwy
// odzysku (auto_blob pod KEK serwera, kopia passkey, licznik/blokada unseal)
// dotyczą poprzedniego klucza - czyścimy je w tym samym zapisie.
onRecordUpdateRequest((e) => {
  const lib = require(__hooks + '/lib/chatAutoRecovery.js')
  try {
    const record = e.record
    const original = record && typeof record.original === 'function' ? record.original() : null
    lib.clearStaleRecoveryOnBlobChange(record, original)
  } catch (err) {
    console.log('chat_auto_recovery_reset_cleanup_failed')
  }
  e.next()
}, 'chat_key_backups')
