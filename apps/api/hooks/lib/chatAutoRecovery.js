// Issue #718: automatyczne odzyskanie dostępu do szyfrowanego czatu po świeżym
// logowaniu kodem OTP (nowe urządzenie). Logika jest czysta i wstrzykiwana:
// ten sam plik ładuje JSVM PocketBase (require w hooku) i testy Node.
//
// Zasady:
// - świeże OTP = jednorazowy grant w krótkim oknie (5 min), zużywany po udanym unseal;
// - unseal ma twardy limit prób (5) i blokadę 15 min (styl Signal SVR);
// - każda osoba ma osobny klucz liczony z klucza głównego CHAT_E2EE_KEK_V1 (ADR-0120, #814);
// - klucz główny i klucze osób nie są nigdy logowane ani zwracane;
// - magazyn świeżych OTP jest wstrzykiwany (w PB `$app.store()` wspólny dla runtime'ów
//   JSVM, w testach zwykła Map) - `globalThis` nie jest wspólny między runtime'ami (#655).
//
// Brak const/let/arrow na poziomie modułu: JSVM PocketBase ładuje plik przez require().
'use strict'

var OTP_RECOVERY_WINDOW_MS = 5 * 60 * 1000
var MAX_UNSEAL_ATTEMPTS = 5
var UNSEAL_LOCKOUT_MS = 15 * 60 * 1000
var CURRENT_KEK_VERSION = 1
var MAX_PAYLOAD_LENGTH = 4000
var FRESH_OTP_KEY_PREFIX = 'e2eeFreshOtp:'
var USER_KEY_INFO = 'ordynariat-chat-auto-recovery-v1|'

// --- magazyn (Map albo $app.store(): get/set + remove/delete) ----------------

function storeKey(userId) {
  return FRESH_OTP_KEY_PREFIX + String(userId || '')
}

function storeSet(store, key, value) {
  if (store && typeof store.set === 'function') store.set(key, value)
}

function storeGet(store, key) {
  if (store && typeof store.get === 'function') return store.get(key)
  return undefined
}

function storeRemove(store, key) {
  if (!store) return
  if (typeof store.remove === 'function') store.remove(key)
  else if (typeof store.delete === 'function') store.delete(key)
}

/** Zapisuje czas udanego logowania OTP dla użytkownika (ms). */
function recordFreshOtpAuth(store, userId, nowMs) {
  var id = String(userId || '')
  if (!id) return
  var now = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now()
  storeSet(store, storeKey(id), String(now))
}

/** Czy użytkownik ma świeże OTP (nie starsze niż OTP_RECOVERY_WINDOW_MS). */
function hasFreshOtpAuth(store, userId, nowMs) {
  var id = String(userId || '')
  if (!id) return false
  var raw = storeGet(store, storeKey(id))
  if (raw === null || raw === undefined || raw === '') return false
  var ts = Number(raw)
  if (!isFinite(ts)) return false
  var now = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now()
  return now - ts <= OTP_RECOVERY_WINDOW_MS
}

/** Zużywa grant OTP (jednorazowy po udanym unseal). */
function consumeFreshOtpAuth(store, userId) {
  var id = String(userId || '')
  if (!id) return
  storeRemove(store, storeKey(id))
}

// --- klucz odzyskiwania -----------------------------------------------------

/**
 * Klucz główny bez białych znaków na brzegach albo null, gdy go brak lub jest
 * krótszy niż 32 znaki (tak samo waliduje go entrypoint).
 */
function normalizeRecoveryKey(rawKey) {
  if (rawKey === null || rawKey === undefined) return null
  var key = String(rawKey).trim()
  if (key.length < 32) return null
  return key
}

/**
 * Klucz jednej osoby: HKDF-Expand z SHA-256 (RFC 5869 § 2.3), pierwszy blok.
 * Etap Extract pomijamy (§ 3.3): klucz główny jest losowy, a JSVM nie przekaże
 * surowych bajtów jako klucza HMAC. $security.encrypt wymaga 32 znaków, więc
 * bierzemy 32 znaki hex (128 bitów).
 */
function userRecoveryKey(hmac, masterKey, userId) {
  return String(hmac(USER_KEY_INFO + String(userId) + '\u0001', masterKey)).slice(0, 32)
}

// --- pomocnicze -------------------------------------------------------------

function findBackupRecord(app, userId) {
  if (!app || typeof app.findFirstRecordByFilter !== 'function') return null
  try {
    return app.findFirstRecordByFilter('chat_key_backups', 'user = {:u}', { u: String(userId) }) || null
  } catch (_e) {
    return null
  }
}

function saveRecord(app, record) {
  if (!app || typeof app.save !== 'function') return false
  try {
    app.save(record)
    return true
  } catch (_e) {
    return false
  }
}

function writeLogSafe(writeAccessLog, userId, action) {
  if (typeof writeAccessLog !== 'function') return
  try {
    writeAccessLog(userId, action)
  } catch (_e) {
    // log dostępu nigdy nie blokuje operacji
  }
}

function sendAlertSafe(sendAlertEmail, email) {
  if (typeof sendAlertEmail !== 'function') return
  try {
    sendAlertEmail(email)
  } catch (_e) {
    // alert e-mail nigdy nie blokuje odzyskania
  }
}

// unseal_locked_until: ISO string (nowe wpisy) albo liczba ms (starsze/testy).
function lockUntilMs(value) {
  if (value === null || value === undefined || value === '') return 0
  if (typeof value === 'number') return isFinite(value) ? value : 0
  var text = String(value).trim()
  if (!text) return 0
  if (/^[0-9]+$/.test(text)) return Number(text)
  var parsed = Date.parse(text)
  return isNaN(parsed) ? 0 : parsed
}

function nowOf(value) {
  return typeof value === 'number' && isFinite(value) ? value : Date.now()
}

function kekVersionOf(record) {
  var version = Number(record.get('kek_version') || 0)
  return version >= 1 ? version : CURRENT_KEK_VERSION
}

function cryptoAdapterOf(deps, method) {
  if (!deps.crypto || typeof deps.crypto[method] !== 'function') return null
  if (typeof deps.crypto.hmac !== 'function') return null
  return deps.crypto
}

function enabledFlag(value) {
  return value === true || value === 1 || value === '1' || value === 'true'
}

// --- handlers ---------------------------------------------------------------
// Każdy handler dostaje JEDEN obiekt: dane żądania + wstrzyknięte zależności
// ({ app, crypto, freshOtpStore, recoveryKey, nowMs, sendAlertEmail, writeAccessLog }).
// Zwraca { status, body } - hook JSVM zamienia to na e.json().

/**
 * Zapisuje zaszyfrowaną kopię klucza czatu na nowe urządzenie.
 * @param {{authId: string, payload: string, recoveryKey: string, app: object, crypto: object}} input
 */
function handleSeal(input) {
  var deps = input || {}
  var authId = String(deps.authId || '')
  if (!authId) return { status: 401, body: { code: 'unauthorized' } }

  var key = normalizeRecoveryKey(deps.recoveryKey)
  if (!key) return { status: 503, body: { code: 'recovery_not_configured' } }

  var payload = deps.payload
  if (typeof payload !== 'string' || payload.length === 0 || payload.length > MAX_PAYLOAD_LENGTH) {
    return { status: 400, body: { code: 'invalid_payload' } }
  }

  var record = findBackupRecord(deps.app, authId)
  if (!record) return { status: 404, body: { code: 'backup_not_found' } }

  var adapter = cryptoAdapterOf(deps, 'encrypt')
  if (!adapter) return { status: 500, body: { code: 'crypto_unavailable' } }

  var blob = ''
  try {
    blob = adapter.encrypt(payload, userRecoveryKey(adapter.hmac, key, authId))
  } catch (_e) {
    return { status: 500, body: { code: 'seal_failed' } }
  }
  if (blob === null || blob === undefined || blob === '') {
    return { status: 500, body: { code: 'seal_failed' } }
  }

  record.set('auto_blob', String(blob))
  record.set('kek_version', CURRENT_KEK_VERSION)
  record.set('auto_recovery_enabled', true)
  record.set('failed_unseal_attempts', 0)
  record.set('unseal_locked_until', '')
  if (!saveRecord(deps.app, record)) return { status: 500, body: { code: 'save_failed' } }

  return { status: 200, body: { ok: true, kekVersion: CURRENT_KEK_VERSION } }
}

/**
 * Odszyfrowuje kopię klucza po świeżym OTP; limit prób i blokada 15 min.
 * @param {{authId: string, userEmail?: string, app: object, crypto: object,
 *          freshOtpStore: object, recoveryKey: string, nowMs?: number,
 *          sendAlertEmail?: Function, writeAccessLog?: Function}} input
 */
function handleUnseal(input) {
  var deps = input || {}
  var authId = String(deps.authId || '')
  if (!authId) return { status: 401, body: { code: 'unauthorized' } }
  var nowMs = nowOf(deps.nowMs)

  if (!hasFreshOtpAuth(deps.freshOtpStore, authId, nowMs)) {
    writeLogSafe(deps.writeAccessLog, authId, 'e2ee_auto_recovery_unseal_denied')
    return { status: 403, body: { code: 'fresh_otp_required' } }
  }

  var key = normalizeRecoveryKey(deps.recoveryKey)
  if (!key) return { status: 503, body: { code: 'recovery_not_configured' } }

  var record = findBackupRecord(deps.app, authId)
  if (!record || !enabledFlag(record.get('auto_recovery_enabled')) || !record.get('auto_blob')) {
    return { status: 404, body: { code: 'backup_not_found' } }
  }

  var lockedUntil = lockUntilMs(record.get('unseal_locked_until'))
  if (lockedUntil > nowMs) {
    writeLogSafe(deps.writeAccessLog, authId, 'e2ee_auto_recovery_unseal_locked')
    return {
      status: 429,
      body: { code: 'unseal_locked', retryAfterSec: Math.ceil((lockedUntil - nowMs) / 1000) },
    }
  }

  // Wygasła blokada otwiera nowe okno prób (#830): bez resetu licznika piąta
  // porażka z poprzedniego okna natychmiast blokowałaby ponownie.
  var baseAttempts = Number(record.get('failed_unseal_attempts') || 0)
  if (lockedUntil > 0) {
    baseAttempts = 0
    record.set('unseal_locked_until', '')
  }

  var adapter = cryptoAdapterOf(deps, 'decrypt')
  if (!adapter) return { status: 500, body: { code: 'crypto_unavailable' } }

  var decrypted = null
  var decryptedOk = false
  try {
    decrypted = adapter.decrypt(String(record.get('auto_blob')), userRecoveryKey(adapter.hmac, key, authId))
    decryptedOk = decrypted !== null && decrypted !== undefined
  } catch (_e) {
    decryptedOk = false
  }

  if (!decryptedOk) {
    var attempts = baseAttempts + 1
    record.set('failed_unseal_attempts', attempts)
    if (attempts >= MAX_UNSEAL_ATTEMPTS) {
      record.set('unseal_locked_until', new Date(nowMs + UNSEAL_LOCKOUT_MS).toISOString())
      saveRecord(deps.app, record)
      writeLogSafe(deps.writeAccessLog, authId, 'e2ee_auto_recovery_unseal_locked')
      return {
        status: 429,
        body: { code: 'unseal_locked', retryAfterSec: Math.ceil(UNSEAL_LOCKOUT_MS / 1000) },
      }
    }
    saveRecord(deps.app, record)
    writeLogSafe(deps.writeAccessLog, authId, 'e2ee_auto_recovery_unseal_failed')
    return { status: 500, body: { code: 'unseal_failed' } }
  }

  var kekVersion = kekVersionOf(record)
  record.set('failed_unseal_attempts', 0)
  record.set('unseal_locked_until', '')
  if (!saveRecord(deps.app, record)) return { status: 500, body: { code: 'save_failed' } }

  consumeFreshOtpAuth(deps.freshOtpStore, authId)
  writeLogSafe(deps.writeAccessLog, authId, 'e2ee_auto_recovery_unseal')
  sendAlertSafe(deps.sendAlertEmail, deps.userEmail)

  return { status: 200, body: { payload: String(decrypted), kekVersion: kekVersion } }
}

/**
 * Reset tożsamości czatu zapisuje NOWY `blob` kopii klucza. Stare warstwy odzysku
 * (auto_blob pod KEK serwera, kopia passkey, licznik i blokada unseal) dotyczą
 * poprzedniego klucza, więc znikają w tym samym zapisie (#743). Nowy passkey
 * wysłany razem z blobem zostaje. Zwraca true, gdy `blob` naprawdę się zmienił.
 */
function clearStaleRecoveryOnBlobChange(record, original) {
  if (!record || !original) return false
  if (String(record.get('blob') || '') === String(original.get('blob') || '')) return false
  record.set('auto_blob', '')
  record.set('auto_recovery_enabled', false)
  record.set('failed_unseal_attempts', 0)
  record.set('unseal_locked_until', '')
  if (String(record.get('passkey_blob') || '') === String(original.get('passkey_blob') || '')) {
    record.set('passkey_blob', '')
    record.set('passkey_credential_id', '')
  }
  return true
}

/**
 * Wyłącza automatyczne odzyskiwanie i czyści zaszyfrowaną kopię.
 * @param {{authId: string, app: object}} input
 */
function handleDisable(input) {
  var deps = input || {}
  var authId = String(deps.authId || '')
  if (!authId) return { status: 401, body: { code: 'unauthorized' } }

  var record = findBackupRecord(deps.app, authId)
  if (!record) return { status: 404, body: { code: 'backup_not_found' } }

  record.set('auto_blob', '')
  record.set('auto_recovery_enabled', false)
  record.set('failed_unseal_attempts', 0)
  record.set('unseal_locked_until', '')
  if (!saveRecord(deps.app, record)) return { status: 500, body: { code: 'save_failed' } }

  return { status: 200, body: { ok: true, autoRecoveryEnabled: false } }
}

module.exports = {
  OTP_RECOVERY_WINDOW_MS: OTP_RECOVERY_WINDOW_MS,
  MAX_UNSEAL_ATTEMPTS: MAX_UNSEAL_ATTEMPTS,
  UNSEAL_LOCKOUT_MS: UNSEAL_LOCKOUT_MS,
  CURRENT_KEK_VERSION: CURRENT_KEK_VERSION,
  MAX_PAYLOAD_LENGTH: MAX_PAYLOAD_LENGTH,
  recordFreshOtpAuth: recordFreshOtpAuth,
  hasFreshOtpAuth: hasFreshOtpAuth,
  consumeFreshOtpAuth: consumeFreshOtpAuth,
  normalizeRecoveryKey: normalizeRecoveryKey,
  userRecoveryKey: userRecoveryKey,
  clearStaleRecoveryOnBlobChange: clearStaleRecoveryOnBlobChange,
  handleSeal: handleSeal,
  handleUnseal: handleUnseal,
  handleDisable: handleDisable,
}
