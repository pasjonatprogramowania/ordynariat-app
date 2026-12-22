// Issue #723: parowanie urządzeń QR w czacie E2E (zero-knowledge).
// Telefon pielgrzyma skanuje QR z desktopu i zatwierdza parowanie; serwer widzi tylko
// klucz efemeryczny, 4-cyfrowy kod weryfikacyjny i opakowany ładunek (nigdy klucza w jawnej postaci).
// Brak const/let/arrow: JSVM PocketBase ładuje te pliki przez require().

var PAIRING_TTL_MS = 3 * 60 * 1000
var MAX_WRAPPED_PAYLOAD = 8000
var MIN_EPHEMERAL_PUB = 40
var MAX_EPHEMERAL_PUB = 200
var COLLECTION = 'chat_device_pairings'

/** 4-cyfrowy kod weryfikacyjny. `randomDigitsFn` zwraca liczbę 0..9999 (wstrzykiwane w testach). */
function generateVerifyCode(randomDigitsFn) {
  var value
  if (typeof randomDigitsFn === 'function') value = Number(randomDigitsFn())
  else value = Math.floor(Math.random() * 10000)
  if (!isFinite(value)) value = 0
  var n = Math.floor(Math.abs(value)) % 10000
  var out = String(n)
  while (out.length < 4) out = '0' + out
  return out
}

/** Format daty PocketBase: 'YYYY-MM-DD HH:mm:ss.sssZ'. */
function pairingExpiresAt(nowMs) {
  return new Date(nowMs + PAIRING_TTL_MS).toISOString().replace('T', ' ')
}

/** Data z bazy na milisekundy; nieparsowalna data = 0 (wygasa, fail-closed). */
function parseDateMs(value) {
  var raw = value === null || value === undefined ? '' : String(value).trim()
  if (!raw) return 0
  if (raw.indexOf('T') === -1) raw = raw.replace(' ', 'T')
  var ms = Date.parse(raw)
  return isNaN(ms) ? 0 : ms
}

function nowValue(deps) {
  return typeof deps.nowMs === 'number' ? deps.nowMs : Date.now()
}

/** Rekord po id; PocketBase rzuca wyjątkiem, gdy go nie ma - traktujemy to jak 404. */
function findPairing(app, pairingId) {
  var id = String(pairingId || '').trim()
  if (!id) return null
  try {
    return app.findRecordById(COLLECTION, id)
  } catch (_e) {
    return null
  }
}

function requireAuth(deps) {
  return String(deps.authId || '').trim()
}

function handleCreatePairing(deps) {
  deps = deps || {}
  var authId = requireAuth(deps)
  if (!authId) return { status: 401, body: { code: 'unauthorized' } }
  var ephemeralPub = typeof deps.ephemeralPub === 'string' ? deps.ephemeralPub.trim() : ''
  if (ephemeralPub.length < MIN_EPHEMERAL_PUB || ephemeralPub.length > MAX_EPHEMERAL_PUB) {
    return { status: 400, body: { code: 'invalid_ephemeral_pub' } }
  }
  var verifyCode = generateVerifyCode(deps.generateCode)
  var expiresAt = pairingExpiresAt(nowValue(deps))
  var collection = deps.app.findCollectionByNameOrId(COLLECTION)
  var record = new Record(collection)
  record.set('user', authId)
  record.set('ephemeral_pub', ephemeralPub)
  record.set('verify_code', verifyCode)
  record.set('wrapped_payload', '')
  record.set('status', 'pending')
  record.set('expires_at', expiresAt)
  deps.app.save(record)
  return {
    status: 201,
    body: { id: String(record.id || ''), verifyCode: verifyCode, expiresAt: expiresAt },
  }
}

function handleApprovePairing(deps) {
  deps = deps || {}
  var authId = requireAuth(deps)
  if (!authId) return { status: 401, body: { code: 'unauthorized' } }
  var wrappedPayload = typeof deps.wrappedPayload === 'string' ? deps.wrappedPayload : ''
  if (!wrappedPayload || wrappedPayload.length > MAX_WRAPPED_PAYLOAD) {
    return { status: 400, body: { code: 'invalid_wrapped_payload' } }
  }
  var app = deps.app
  var record = findPairing(app, deps.pairingId)
  if (!record) return { status: 404, body: { code: 'pairing_not_found' } }
  if (String(record.get('user') || '') !== authId) return { status: 403, body: { code: 'forbidden' } }
  if (String(record.get('status') || '') !== 'pending') {
    return { status: 409, body: { code: 'pairing_not_pending' } }
  }
  if (parseDateMs(record.get('expires_at')) <= nowValue(deps)) {
    record.set('status', 'expired')
    app.save(record)
    return { status: 410, body: { code: 'pairing_expired' } }
  }
  if (String(deps.verifyCode || '') !== String(record.get('verify_code') || '')) {
    return { status: 400, body: { code: 'verify_code_mismatch' } }
  }
  record.set('wrapped_payload', wrappedPayload)
  record.set('status', 'completed')
  app.save(record)
  if (typeof deps.writeSecurityEvent === 'function') {
    // Audyt nie może przewrócić udanego parowania; bez PII i bez ładunku.
    try {
      deps.writeSecurityEvent('e2ee_qr_pairing_approved')
    } catch (_e) {
      /* ignore */
    }
  }
  return { status: 200, body: { ok: true } }
}

function handleConsumePairing(deps) {
  deps = deps || {}
  var authId = requireAuth(deps)
  if (!authId) return { status: 401, body: { code: 'unauthorized' } }
  var app = deps.app
  var record = findPairing(app, deps.pairingId)
  if (!record) return { status: 404, body: { code: 'pairing_not_found' } }
  if (String(record.get('user') || '') !== authId) return { status: 403, body: { code: 'forbidden' } }

  var status = String(record.get('status') || '')
  if (status === 'pending') {
    if (parseDateMs(record.get('expires_at')) <= nowValue(deps)) {
      record.set('status', 'expired')
      app.save(record)
      return { status: 410, body: { code: 'pairing_expired' } }
    }
    return { status: 202, body: { status: 'pending' } }
  }
  if (status !== 'completed') return { status: 410, body: { code: 'pairing_already_consumed' } }

  // Ładunek odczytujemy raz i natychmiast czyścimy - drugie pobranie niemożliwe.
  var wrappedPayload = String(record.get('wrapped_payload') || '')
  record.set('wrapped_payload', '')
  record.set('status', 'consumed')
  app.save(record)
  return { status: 200, body: { status: 'completed', wrappedPayload: wrappedPayload } }
}

module.exports = {
  PAIRING_TTL_MS: PAIRING_TTL_MS,
  MAX_WRAPPED_PAYLOAD: MAX_WRAPPED_PAYLOAD,
  generateVerifyCode: generateVerifyCode,
  handleCreatePairing: handleCreatePairing,
  handleApprovePairing: handleApprovePairing,
  handleConsumePairing: handleConsumePairing,
}
