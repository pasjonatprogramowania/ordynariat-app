// S-12 (#290): walidacja subskrypcji Web Push przed zapisem.
// Push-worker wysyła POST pod `endpoint`, więc dowolny adres pozwoliłby kierować
// żądania workera w sieć wewnętrzną. Przyjmujemy tylko HTTPS (port 443) do usług
// push przeglądarek; adresy IP, localhost i nazwy usług Dockera nie pasują do listy.
// Czysty CommonJS: ładuje go JSVM PocketBase i testy Node (apps/api/tests/push-endpoint.test.mjs).
'use strict'

// Chrome/Edge na Androidzie (FCM), Firefox (Mozilla autopush), Edge na Windows (WNS), Safari (APNs).
var PUSH_SERVICE_DOMAINS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.services.mozilla.com',
  'notify.windows.com',
  'push.apple.com',
]

var MAX_ENDPOINT_LENGTH = 1024

function isAllowedPushEndpoint(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ENDPOINT_LENGTH) return false
  // Host tylko z liter, cyfr, kropek i myślników: bez userinfo, IPv6 i ukośników wstecznych.
  var match = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::(\d+))?(\/[^\s\\]*)?$/i.exec(value)
  if (!match) return false
  if (match[2] !== undefined && match[2] !== '443') return false
  var host = match[1].toLowerCase()
  for (var i = 0; i < PUSH_SERVICE_DOMAINS.length; i++) {
    var domain = PUSH_SERVICE_DOMAINS[i]
    if (host === domain || host.slice(-(domain.length + 1)) === '.' + domain) return true
  }
  return false
}

// Klucz publiczny P-256 (65 bajtów, 0x04 na początku) w base64url: 87 znaków od „B”.
function isValidP256dh(value) {
  return typeof value === 'string' && /^B[A-Za-z0-9_-]{86}=?$/.test(value)
}

// Sekret uwierzytelniający (16 bajtów) w base64url: 22 znaki.
function isValidAuthSecret(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{22}(==)?$/.test(value)
}

/** Nazwa pierwszego błędnego pola subskrypcji albo `null`, gdy wszystko poprawne. */
function validatePushSubscription(sub) {
  if (!isAllowedPushEndpoint(sub.endpoint)) return 'endpoint'
  if (!isValidP256dh(sub.p256dh)) return 'p256dh'
  if (!isValidAuthSecret(sub.auth)) return 'auth'
  return null
}

module.exports = {
  PUSH_SERVICE_DOMAINS: PUSH_SERVICE_DOMAINS,
  isAllowedPushEndpoint: isAllowedPushEndpoint,
  isValidP256dh: isValidP256dh,
  isValidAuthSecret: isValidAuthSecret,
  validatePushSubscription: validatePushSubscription,
}
