// ADR-0105 (#583, część D): transmisja tłumaczenia mszy przez Icecast.
// Czysty CommonJS: ten sam plik ładuje JSVM PocketBase (require(__hooks + '/lib/liveMass.js'))
// i testy Node (apps/api/tests/live-mass.test.mjs). HMAC podaje wywołujący:
// w JSVM `$security.hs256`, w testach `node:crypto` — oba zwracają hex.
'use strict'

/** Jedyny punkt montowania = limit jednej transmisji (Icecast odrzuca drugie źródło). */
var LIVE_MOUNT = '/msza.mp3'
var SOURCE_TTL_SECONDS = 12 * 60 * 60
var LISTENER_TTL_SECONDS = 5 * 60
var MIN_SECRET_LENGTH = 32

function requireSecret(secret) {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) {
    throw new Error('LIVE_MASS_SECRET nie jest ustawiony (min. 32 znaki)')
  }
}

/** Porównanie bez wczesnego wyjścia (stały czas względem treści). */
function safeEqual(a, b) {
  if (a.length !== b.length) return false
  var diff = 0
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** Token `rodzaj.podmiot.wygaśnięcie.podpis`; podmiot to id rekordu (bez kropek). */
function signToken(hmac, secret, kind, sub, exp) {
  requireSecret(secret)
  var body = kind + '.' + sub + '.' + exp
  return body + '.' + hmac(body, secret)
}

/** Zwraca { kind, sub, exp } albo null (zły format, rodzaj, podpis, wygasły). */
function verifyToken(hmac, secret, token, kind, nowSeconds) {
  if (typeof secret !== 'string' || secret.length < MIN_SECRET_LENGTH) return null
  if (typeof token !== 'string') return null
  var parts = token.split('.')
  if (parts.length !== 4 || parts[0] !== kind || !parts[1] || !/^\d+$/.test(parts[2])) return null
  var expected = hmac(parts[0] + '.' + parts[1] + '.' + parts[2], secret)
  if (!safeEqual(String(expected), parts[3])) return null
  var exp = Number(parts[2])
  if (exp < nowSeconds) return null
  return { kind: parts[0], sub: parts[1], exp: exp }
}

/** Icecast przekazuje w `mount` także zapytanie: `/msza.mp3?ticket=…`. */
function ticketFromMount(mount) {
  var query = String(mount || '').split('?')[1] || ''
  var pairs = query.split('&')
  for (var i = 0; i < pairs.length; i++) {
    var kv = pairs[i].split('=')
    if (kv[0] === 'ticket') {
      try {
        return decodeURIComponent(kv[1] || '')
      } catch (err) {
        return ''
      }
    }
  }
  return ''
}

function isLiveMount(mount) {
  return String(mount || '').split('?')[0] === LIVE_MOUNT
}

/** `status-json.xsl`: `source` jest obiektem przy jednym źródle i tablicą przy wielu. */
function statusFromIcecast(json) {
  var stats = json && json.icestats
  var sources = stats && stats.source ? [].concat(stats.source) : []
  for (var i = 0; i < sources.length; i++) {
    var url = String((sources[i] && sources[i].listenurl) || '')
    if (url.slice(-LIVE_MOUNT.length) === LIVE_MOUNT) {
      var genre = String((sources[i] && sources[i].genre) || '')
        .trim()
        .toLowerCase()
      return {
        live: true,
        listeners: Number(sources[i].listeners) || 0,
        mode: genre === 'voice' ? 'voice' : 'machine',
      }
    }
  }
  return { live: false, listeners: 0, mode: 'machine' }
}

function canBroadcast(actor) {
  return actor.isSuperadmin === true || actor.role === 'admin'
}

module.exports = {
  LIVE_MOUNT: LIVE_MOUNT,
  SOURCE_TTL_SECONDS: SOURCE_TTL_SECONDS,
  LISTENER_TTL_SECONDS: LISTENER_TTL_SECONDS,
  signToken: signToken,
  verifyToken: verifyToken,
  ticketFromMount: ticketFromMount,
  isLiveMount: isLiveMount,
  statusFromIcecast: statusFromIcecast,
  canBroadcast: canBroadcast,
}
