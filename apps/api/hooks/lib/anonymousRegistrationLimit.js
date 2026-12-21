// Issue #187: limit anonimowych zapisów uczestnika.
//
// Licznik trzymamy w procesowym magazynie `$app.store()`, bo PocketBase uruchamia
// hooki w puli osobnych runtime'ów goja — każdy ma własne `globalThis`, więc
// licznik w `globalThis` nie byłby wspólny między żądaniami. Gdy magazyn nie jest
// podany (testy jednostkowe Node), używamy magazynu w pamięci modułu.
//
// Ograniczenie: magazyn jest per proces — restart API (i każda replika) zaczyna
// z pustym oknem. Przy jednym kontenerze PocketBase to wystarcza; przy skalowaniu
// poziomym trzeba przenieść licznik do bazy.
//
// Ten sam plik ładuje JSVM PocketBase (require(__hooks + '/lib/...')) i testy Node.
'use strict'

var WINDOW_MS = 60 * 60 * 1000
var MAX_PER_IP = 5
var MAX_PER_EMAIL = 3
var IP_PREFIX = 'anonRegLimit:ip:'
var EMAIL_PREFIX = 'anonRegLimit:email:'

// Domyślny magazyn w pamięci: te same get/set co `$app.store()`, wartością jest
// JSON z tablicą znaczników czasu (string, jak w magazynie PocketBase).
var memoryData = new Map()
var memoryStore = {
  get: function (key) {
    return memoryData.has(key) ? memoryData.get(key) : undefined
  },
  set: function (key, value) {
    memoryData.set(key, value)
  },
  remove: function (key) {
    memoryData.delete(key)
  },
}

function parseStamps(raw) {
  if (raw === null || raw === undefined || raw === '') return []
  try {
    var parsed = JSON.parse(String(raw))
    if (!Array.isArray(parsed)) return []
    var stamps = []
    for (var i = 0; i < parsed.length; i++) {
      if (typeof parsed[i] === 'number' && isFinite(parsed[i])) stamps.push(parsed[i])
    }
    return stamps
  } catch (err) {
    return []
  }
}

function prune(stamps, cutoff) {
  var kept = []
  for (var i = 0; i < stamps.length; i++) {
    if (stamps[i] > cutoff) kept.push(stamps[i])
  }
  return kept
}

// Czyta klucz i od razu przycina wygasłe znaczniki (zapis z powrotem tylko gdy
// wartość faktycznie się zmieniła) — osobny sweep nie jest potrzebny.
// Gdy magazyn ma `setFunc`, nie zapisujemy: zwykły set mógłby nadpisać równoległą
// aktualizację setFunc (lost update). Puste listy kasujemy z magazynu.
function read(store, key, cutoff) {
  var raw = store.get(key)
  var stamps = prune(parseStamps(raw), cutoff)
  if (typeof store.setFunc === 'function') return stamps
  if (raw === null || raw === undefined) return stamps
  if (stamps.length === 0) {
    if (typeof store.remove === 'function') store.remove(key)
    return stamps
  }
  var next = JSON.stringify(stamps)
  if (String(raw) !== next) store.set(key, next)
  return stamps
}

// Sprawdza limit i zapisuje próbę. Gdy magazyn ma `setFunc` (atomowa aktualizacja),
// używa go, żeby równoległe żądania nie przekroczyły limitu wyścigiem get/set.
function checkAndRecord(store, key, nowMs, cutoff, max) {
  if (typeof store.setFunc === 'function') {
    var allowed = false
    store.setFunc(key, function (oldValue) {
      var stamps = prune(parseStamps(oldValue), cutoff)
      allowed = stamps.length < max
      if (allowed) stamps.push(nowMs)
      return JSON.stringify(stamps)
    })
    return allowed
  }
  var stamps = read(store, key, cutoff)
  if (stamps.length >= max) return false
  stamps.push(nowMs)
  store.set(key, JSON.stringify(stamps))
  return true
}

/**
 * Sprawdza limity i — jeśli żaden nie został przekroczony — zapisuje próbę.
 * @param {string} ip skrót IP (hook podaje sha256, testy mogą podać dowolny klucz)
 * @param {string} email znormalizowany e-mail lub skrót; pusty pomija limit e-mail
 * @param {number} [now] znacznik czasu w ms (testy podają go wprost)
 * @param {{get: function(string): *, set: function(string, *): void}} [store]
 *   magazyn procesowy (`$app.store()`); pominięty → magazyn w pamięci modułu
 * @returns {boolean} true gdy próba mieści się w limicie
 */
function allowAnonymousRegistration(ip, email, now, store) {
  var target =
    store && typeof store.get === 'function' && typeof store.set === 'function' ? store : memoryStore
  var nowMs = typeof now === 'number' && isFinite(now) ? now : Date.now()
  var cutoff = nowMs - WINDOW_MS
  var ipKey = String(ip === null || ip === undefined || ip === '' ? 'unknown' : ip)
  var emailKey = String(email === null || email === undefined ? '' : email)
    .trim()
    .toLowerCase()
  if (read(target, IP_PREFIX + ipKey, cutoff).length >= MAX_PER_IP) return false
  if (emailKey && read(target, EMAIL_PREFIX + emailKey, cutoff).length >= MAX_PER_EMAIL) return false
  // E-mail przed IP: żądanie odrzucone przez limit e-mail nie zużywa miejsca IP.
  if (emailKey && !checkAndRecord(target, EMAIL_PREFIX + emailKey, nowMs, cutoff, MAX_PER_EMAIL)) {
    return false
  }
  if (!checkAndRecord(target, IP_PREFIX + ipKey, nowMs, cutoff, MAX_PER_IP)) return false
  return true
}

/** Czyści licznik w pamięci modułu — używane wyłącznie w testach. */
function resetAnonymousRegistrationLimit() {
  memoryData.clear()
}

module.exports = {
  allowAnonymousRegistration: allowAnonymousRegistration,
  resetAnonymousRegistrationLimit: resetAnonymousRegistrationLimit,
  WINDOW_MS: WINDOW_MS,
  MAX_PER_IP: MAX_PER_IP,
  MAX_PER_EMAIL: MAX_PER_EMAIL,
}
