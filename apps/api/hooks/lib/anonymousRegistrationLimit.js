// Issue #187: limit anonimowych zapisów uczestnika.
//
// Licznik trzymamy w pamięci procesu, bo żadna istniejąca kolekcja nie ma
// jednocześnie miejsca na e-mail i skrót IP: `access_logs.action` jest słownikiem
// operacji RODO, a `email_messages` opisuje wysyłki. Dopisywanie tam pól
// zmieniałoby znaczenie tych kolekcji i wymagało migracji.
//
// Ograniczenie: licznik jest per proces — restart API (i każda replika) zaczyna
// z pustym oknem. Przy jednym kontenerze PocketBase to wystarcza; przy skalowaniu
// poziomym trzeba przenieść licznik do bazy.
//
// Ten sam plik ładuje JSVM PocketBase (require(__hooks + '/lib/...')) i testy Node.
'use strict'

var WINDOW_MS = 60 * 60 * 1000
var MAX_PER_IP = 5
var MAX_PER_EMAIL = 3
var SWEEP_MS = 5 * 60 * 1000

function getState() {
  var state = globalThis.__anonymousRegistrationLimit
  if (!state || !state.ip || !state.email) {
    state = { ip: new Map(), email: new Map(), lastSweep: 0 }
    globalThis.__anonymousRegistrationLimit = state
  }
  return state
}

function prune(map, cutoff) {
  map.forEach(function (stamps, key) {
    var kept = stamps.filter(function (t) {
      return t > cutoff
    })
    if (kept.length === 0) map.delete(key)
    else map.set(key, kept)
  })
}

function countWithin(map, key, cutoff) {
  var stamps = map.get(key)
  if (!stamps) return 0
  var count = 0
  for (var i = 0; i < stamps.length; i++) {
    if (stamps[i] > cutoff) count++
  }
  return count
}

function record(map, key, now) {
  var stamps = map.get(key)
  if (!stamps) {
    map.set(key, [now])
    return
  }
  stamps.push(now)
}

/**
 * Sprawdza limity i — jeśli żaden nie został przekroczony — zapisuje próbę.
 * @param {string} ip skrót IP (hook podaje sha256, testy mogą podać dowolny klucz)
 * @param {string} email znormalizowany e-mail lub skrót; pusty pomija limit e-mail
 * @param {number} [now] znacznik czasu w ms (testy podają go wprost)
 * @returns {boolean} true gdy próba mieści się w limicie
 */
function allowAnonymousRegistration(ip, email, now) {
  var state = getState()
  var nowMs = typeof now === 'number' && isFinite(now) ? now : Date.now()
  var cutoff = nowMs - WINDOW_MS
  if (nowMs - state.lastSweep > SWEEP_MS) {
    prune(state.ip, cutoff)
    prune(state.email, cutoff)
    state.lastSweep = nowMs
  }
  var ipKey = String(ip === null || ip === undefined || ip === '' ? 'unknown' : ip)
  var emailKey = String(email === null || email === undefined ? '' : email)
    .trim()
    .toLowerCase()
  if (countWithin(state.ip, ipKey, cutoff) >= MAX_PER_IP) return false
  if (emailKey && countWithin(state.email, emailKey, cutoff) >= MAX_PER_EMAIL) return false
  record(state.ip, ipKey, nowMs)
  if (emailKey) record(state.email, emailKey, nowMs)
  return true
}

/** Czyści licznik — używane wyłącznie w testach. */
function resetAnonymousRegistrationLimit() {
  var state = getState()
  state.ip.clear()
  state.email.clear()
  state.lastSweep = 0
}

module.exports = {
  allowAnonymousRegistration: allowAnonymousRegistration,
  resetAnonymousRegistrationLimit: resetAnonymousRegistrationLimit,
  WINDOW_MS: WINDOW_MS,
  MAX_PER_IP: MAX_PER_IP,
  MAX_PER_EMAIL: MAX_PER_EMAIL,
}
