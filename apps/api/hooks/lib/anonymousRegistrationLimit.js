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
// Znaczniki żyją w koszykach godzinowych (klucz zawiera numer koszyka), a okno
// przesuwne to suma poprzedniego, bieżącego i następnego koszyka (następny liczy
// się, gdy zegar cofnie się przez granicę godziny). Bieżący koszyk jest zapisywany
// tylko przez setFunc, a sweep usuwa wyłącznie koszyki starsze niż poprzedni — dzięki
// temu równoległy zapis nigdy nie traci świeżego znacznika wskutek sweepu.
//
// Ten sam plik ładuje JSVM PocketBase (require(__hooks + '/lib/...')) i testy Node.
'use strict'

var WINDOW_MS = 60 * 60 * 1000
var SWEEP_INTERVAL_MS = 5 * 60 * 1000
var MAX_PER_IP = 30
var MAX_PER_IP_LIMIT = 1000
var MAX_PER_EMAIL = 3

/** Waliduje limit per IP z env (`1..=1000`), przy błędnej/pustej wartości zwraca domyślne `30`. */
function resolveMaxPerIp(raw) {
  if (raw === null || raw === undefined) return MAX_PER_IP
  var text = String(raw).trim()
  if (!/^[0-9]+$/.test(text)) return MAX_PER_IP
  var parsed = Number(text)
  if (!isFinite(parsed) || parsed < 1 || parsed > MAX_PER_IP_LIMIT) return MAX_PER_IP
  return parsed
}
var IP_PREFIX = 'anonRegLimit:ip:'
var EMAIL_PREFIX = 'anonRegLimit:email:'
var LAST_SWEEP_KEY = 'anonRegLimit:lastSweep'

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
  getAll: function () {
    var copy = {}
    memoryData.forEach(function (value, key) {
      copy[key] = value
    })
    return copy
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

function bucketOf(nowMs) {
  return Math.floor(nowMs / WINDOW_MS)
}

function storageKey(prefix, bucket, key) {
  return prefix + bucket + ':' + key
}

// Czyta znaczniki jednego klucza i odrzuca wygasłe. Nie zapisuje ani nie usuwa,
// więc równoległy zapis do magazynu nie może zostać nadpisany.
function read(store, key, cutoff) {
  return prune(parseStamps(store.get(key)), cutoff)
}

// Żywe znaczniki okna przesuwnego: poprzedni, bieżący i następny koszyk. Następny
// liczy się, gdy zegar cofnie się przez granicę godziny.
function liveCount(store, prefix, key, nowMs) {
  var bucket = bucketOf(nowMs)
  var cutoff = nowMs - WINDOW_MS
  return (
    read(store, storageKey(prefix, bucket - 1, key), cutoff).length +
    read(store, storageKey(prefix, bucket, key), cutoff).length +
    read(store, storageKey(prefix, bucket + 1, key), cutoff).length
  )
}

// Rezerwuje sweep co SWEEP_INTERVAL_MS na magazyn. Gdy jest `setFunc`, claim jest
// atomowy, więc równoległe żądania nie uruchomią sweepu jednocześnie. Zapisany czas
// w przyszłości oznacza cofnięty zegar — wtedy też przejmujemy sweep, żeby nie
// czekać, aż zegar wróci.
function claimSweep(store, nowMs) {
  if (typeof store.setFunc === 'function') {
    var claimed = false
    store.setFunc(LAST_SWEEP_KEY, function (oldValue) {
      var last = Number(oldValue)
      if (isFinite(last) && last > 0 && last <= nowMs && nowMs - last < SWEEP_INTERVAL_MS) {
        claimed = false
        return String(oldValue)
      }
      claimed = true
      return String(nowMs)
    })
    return claimed
  }
  var last = Number(store.get(LAST_SWEEP_KEY))
  if (isFinite(last) && last > 0 && last <= nowMs && nowMs - last < SWEEP_INTERVAL_MS) return false
  store.set(LAST_SWEEP_KEY, String(nowMs))
  return true
}

// Usuwa klucze limitera z koszyków starszych niż poprzedni. Decyduje wyłącznie
// numer koszyka z klucza (klucze bez poprawnego numeru też są usuwane), nigdy
// wartość ze snapshotu — bieżący i poprzedni koszyk mogą jeszcze być zapisywane.
function sweepExpired(store, nowMs) {
  if (typeof store.getAll !== 'function' || typeof store.remove !== 'function') return
  if (!claimSweep(store, nowMs)) return
  var all = store.getAll()
  if (!all || typeof all !== 'object') return
  var currentBucket = bucketOf(nowMs)
  var keys = Object.keys(all)
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i]
    var prefix = null
    if (key.indexOf(IP_PREFIX) === 0) prefix = IP_PREFIX
    else if (key.indexOf(EMAIL_PREFIX) === 0) prefix = EMAIL_PREFIX
    if (prefix === null) continue
    var rest = key.slice(prefix.length)
    var colon = rest.indexOf(':')
    var bucketText = colon === -1 ? '' : rest.slice(0, colon)
    var bucket = /^[0-9]+$/.test(bucketText) ? Number(bucketText) : NaN
    if (!isFinite(bucket) || bucket < currentBucket - 1) store.remove(key)
  }
}

// Sprawdza limit i zapisuje próbę wyłącznie do bieżącego koszyka. Gdy magazyn ma
// `setFunc` (atomowa aktualizacja), używa go, żeby równoległe żądania nie
// przekroczyły limitu wyścigiem get/set. Liczba znaczników z poprzedniego
// koszyka jest czytana przed setFunc — w środku callbacku nie wolno wołać magazynu.
// Po zapisie czytamy ponownie sąsiednie koszyki: żądanie po drugiej stronie
// godziny mogło dopisać znacznik, którego nie widzieliśmy przed setFunc.
function checkAndRecord(store, prefix, key, nowMs, max) {
  var bucket = bucketOf(nowMs)
  var cutoff = nowMs - WINDOW_MS
  var previousCount = read(store, storageKey(prefix, bucket - 1, key), cutoff).length
  var currentKey = storageKey(prefix, bucket, key)
  if (typeof store.setFunc === 'function') {
    var allowed = false
    store.setFunc(currentKey, function (oldValue) {
      var stamps = prune(parseStamps(oldValue), cutoff)
      allowed = previousCount + stamps.length < max
      if (allowed) stamps.push(nowMs)
      return JSON.stringify(stamps)
    })
    if (!allowed) return false
    var total =
      read(store, storageKey(prefix, bucket - 1, key), cutoff).length +
      read(store, currentKey, cutoff).length +
      read(store, storageKey(prefix, bucket + 1, key), cutoff).length
    // Nadmiarowy własny znacznik usuwamy atomowo; dwa równoległe żądania mogą
    // odrzucić się nawzajem na samej granicy, ale nigdy nie przyjmiemy więcej niż max.
    if (total > max) {
      store.setFunc(currentKey, function (oldValue) {
        var stamps = prune(parseStamps(oldValue), cutoff)
        var index = stamps.indexOf(nowMs)
        if (index !== -1) stamps.splice(index, 1)
        return JSON.stringify(stamps)
      })
      return false
    }
    return true
  }
  var stamps = read(store, currentKey, cutoff)
  if (previousCount + stamps.length >= max) return false
  stamps.push(nowMs)
  store.set(currentKey, JSON.stringify(stamps))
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
function allowAnonymousRegistration(ip, email, now, store, maxPerIp) {
  var ipLimit =
    typeof maxPerIp === 'number' &&
    isFinite(maxPerIp) &&
    maxPerIp >= 1 &&
    maxPerIp <= MAX_PER_IP_LIMIT &&
    Math.floor(maxPerIp) === maxPerIp
      ? maxPerIp
      : MAX_PER_IP
  var target =
    store && typeof store.get === 'function' && typeof store.set === 'function' ? store : memoryStore
  var nowMs = typeof now === 'number' && isFinite(now) ? now : Date.now()
  try {
    sweepExpired(target, nowMs)
  } catch (err) {
    // Błąd sweepu nie może blokować rejestracji ani zmieniać wyniku limitu.
  }
  var ipKey = String(ip === null || ip === undefined || ip === '' ? 'unknown' : ip)
  var emailKey = String(email === null || email === undefined ? '' : email)
    .trim()
    .toLowerCase()
  if (liveCount(target, IP_PREFIX, ipKey, nowMs) >= ipLimit) return false
  if (emailKey && liveCount(target, EMAIL_PREFIX, emailKey, nowMs) >= MAX_PER_EMAIL) return false
  // E-mail przed IP: żądanie odrzucone przez limit e-mail nie zużywa miejsca IP.
  // Odwrotnie slot e-mail zostaje zużyty, gdy limit IP odrzuci próbę w wyścigu
  // równoległych żądań — to strona zachowawcza, zamierzona.
  if (emailKey && !checkAndRecord(target, EMAIL_PREFIX, emailKey, nowMs, MAX_PER_EMAIL)) {
    return false
  }
  if (!checkAndRecord(target, IP_PREFIX, ipKey, nowMs, ipLimit)) return false
  return true
}

/** Czyści licznik w pamięci modułu — używane wyłącznie w testach. */
function resetAnonymousRegistrationLimit() {
  memoryData.clear()
}

module.exports = {
  allowAnonymousRegistration: allowAnonymousRegistration,
  resetAnonymousRegistrationLimit: resetAnonymousRegistrationLimit,
  resolveMaxPerIp: resolveMaxPerIp,
  WINDOW_MS: WINDOW_MS,
  SWEEP_INTERVAL_MS: SWEEP_INTERVAL_MS,
  MAX_PER_IP: MAX_PER_IP,
  MAX_PER_EMAIL: MAX_PER_EMAIL,
}
