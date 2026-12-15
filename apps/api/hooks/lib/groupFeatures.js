// ADR-0095 (#529): egzekwowanie `groups.disabled_features` (ADR-0093) po stronie API.
// Czysty CommonJS: ten sam plik ładuje JSVM PocketBase
// (require(__hooks + '/lib/groupFeatures.js')) i testy Node (apps/api/tests/group-features.test.mjs).
'use strict'

// Jawna lista (a nie prefiks), bo hooki rejestrujemy tylko dla tych kolekcji: hook bez filtra
// zajmowałby maszynę JSVM przy każdym żądaniu. Zgodność z migracjami pilnuje test jednostkowy.
var COLLECTION_FEATURES = {
  chat_attendance_checks: 'chat',
  chat_attendance_entries: 'chat',
  chat_attendance_tokens: 'chat',
  chat_key_backups: 'chat',
  chat_mention_groups: 'chat',
  chat_message_archive: 'chat',
  chat_messages: 'chat',
  chat_pins: 'chat',
  chat_poll_votes: 'chat',
  chat_polls: 'chat',
  chat_push_outbox: 'chat',
  chat_reactions: 'chat',
  chat_room_keys: 'chat',
  chat_room_prefs: 'chat',
  chat_rooms: 'chat',
  chat_user_keys: 'chat',
  recordings: 'nagrania',
  recording_categories: 'nagrania',
  recording_sources: 'nagrania',
  drive_links: 'dysk',
  pilgrimage_documents: 'dokumenty',
}

// Trasy wspólne poprzedzają ogólne prefiksy. Handler sprawdza flagę sam na początku,
// co pilnuje test jednostkowy. Globalny middleware JS (routerUse) zmieniał przydział
// maszyn JSVM i psuł testowy mailbox OTP. Panel admina celowo poza listą.
var PATH_FEATURES = [
  ['/api/ordynariat/ai/cloudflare/status', ['asystent', 'tlumacz', 'msza']],
  ['/api/ordynariat/ai/cloudflare/transcribe', ['msza']],
  ['/api/ordynariat/ai/cloudflare/ocr', ['tlumacz']],
  ['/api/ordynariat/chat/', ['chat']],
  ['/api/ordynariat/assistant/', ['asystent']],
  ['/api/ordynariat/ai/cloudflare/', ['asystent']],
]

var DENIED_MESSAGE = 'Ta funkcja jest wyłączona dla Twojej grupy.'

/** Funkcja, do której należy kolekcja; '' = kolekcja rdzeniowa (nie da się jej wyłączyć). */
function featureForCollection(name) {
  var n = String(name || '')
  return Object.prototype.hasOwnProperty.call(COLLECTION_FEATURES, n) ? COLLECTION_FEATURES[n] : ''
}

/** Funkcje korzystające z trasy własnej; [] = trasa nieobjęta flagami. */
function featuresForPath(path) {
  var p = String(path || '')
  for (var i = 0; i < PATH_FEATURES.length; i++) {
    if (p.indexOf(PATH_FEATURES[i][0]) === 0) return PATH_FEATURES[i][1]
  }
  return []
}

/** Temat realtime: `kolekcja`, `kolekcja/idRekordu`, opcjonalnie z `?options=`. */
function featureForTopic(topic) {
  var t = String(topic || '')
  return featureForCollection(t.split('?')[0].split('/')[0])
}

function groupIdFor(app, auth) {
  var role = auth.getString('role')
  if (role === 'opiekun') return auth.getString('guardian_group')
  if (role !== 'user') return ''
  var pilgrimage = auth.getString('assigned_pilgrimage')
  if (!pilgrimage) return ''
  var rows = app.findRecordsByFilter(
    'participants',
    'user = {:user} && pilgrimage = {:pilgrimage} && status != "cancelled" && group != ""',
    '',
    1,
    0,
    { user: auth.id, pilgrimage: pilgrimage },
  )
  return rows && rows.length > 0 ? rows[0].getString('group') : ''
}

/**
 * Wyłączone funkcje użytkownika: pielgrzym — grupa z zapisu na `assigned_pilgrimage`,
 * opiekun — `guardian_group`. Superadmin, admin, superuser, konta techniczne i anonim: [].
 * Brak grupy lub błąd odczytu = [] (ADR-0093: brak danych = funkcja włączona).
 */
function disabledFeaturesFor(app, auth, cache) {
  if (!auth) return []
  var cacheKey = auth.id ? '__groupFeatures_' + String(auth.id) : ''
  if (cacheKey && cache && Object.prototype.hasOwnProperty.call(cache, cacheKey)) {
    return cache[cacheKey]
  }
  try {
    if (auth.collection().name !== 'users' || auth.getBool('is_superadmin')) return []
    var groupId = groupIdFor(app, auth)
    if (!groupId) return []
    var list = app.findRecordById('groups', groupId).getStringSlice('disabled_features') || []
    var out = []
    for (var i = 0; i < list.length; i++) out.push(String(list[i]))
    if (cacheKey && cache) cache[cacheKey] = out
    return out
  } catch (_err) {
    return []
  }
}

function isFeatureBlocked(app, auth, feature, cache) {
  if (!feature) return false
  return disabledFeaturesFor(app, auth, cache).indexOf(feature) >= 0
}

/** Trasa wspólna jest zamknięta tylko wtedy, gdy zamknięto wszystkie korzystające z niej funkcje. */
function isPathBlocked(app, auth, path) {
  var features = featuresForPath(path)
  if (!features.length) return false
  var disabled = disabledFeaturesFor(app, auth)
  for (var i = 0; i < features.length; i++) {
    if (disabled.indexOf(features[i]) < 0) return false
  }
  return true
}

module.exports = {
  DENIED_MESSAGE: DENIED_MESSAGE,
  FEATURE_COLLECTIONS: Object.keys(COLLECTION_FEATURES),
  featureForCollection: featureForCollection,
  featuresForPath: featuresForPath,
  featureForTopic: featureForTopic,
  disabledFeaturesFor: disabledFeaturesFor,
  isFeatureBlocked: isFeatureBlocked,
  isPathBlocked: isPathBlocked,
}
