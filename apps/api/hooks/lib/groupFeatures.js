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
  chat_device_pairings: 'chat',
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
// Trasy AI Cloudflare (ADR-0080) nie należą już do żadnej funkcji pielgrzyma (ADR-0105).
var PATH_FEATURES = [
  ['/api/ordynariat/chat/', ['chat']],
  // Bilet słuchacza transmisji mszy (ADR-0105); trasy nadawcy i Icecasta nie należą do funkcji pielgrzyma.
  ['/api/ordynariat/live-mass/ticket', ['msza']],
]

var DENIED_MESSAGE = 'Ta funkcja jest wyłączona dla Twojej grupy.'
// ADR-0117 (#689): przełącznik czatu całej pielgrzymki (`pilgrimages.chat_disabled`).
var CHAT_OFF_MESSAGE = 'Czat jest wyłączony w tej pielgrzymce.'
var CHAT_CREATE_COLLECTIONS = [
  'chat_rooms',
  'chat_messages',
  'chat_polls',
  'chat_poll_votes',
  'chat_reactions',
  'chat_pins',
  'chat_attendance_checks',
  'chat_attendance_entries',
  'chat_mention_groups',
]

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

/** ADR-0117: czy czat pielgrzymki jest wyłączony. Puste id lub błąd odczytu = włączony. */
function isPilgrimageChatDisabled(app, pilgrimageId) {
  try {
    var id = String(pilgrimageId || '')
    if (!id) return false
    return app.findRecordById('pilgrimages', id).getBool('chat_disabled') === true
  } catch (_err) {
    return false
  }
}

function pushUnique(list, value) {
  if (value && list.indexOf(value) < 0) list.push(value)
}

/**
 * Zakres użytkownika: grupa z zapisu na `assigned_pilgrimage`, pielgrzymka tej grupy,
 * `assigned_pilgrimage` i pielgrzymka własna (opiekun: grupa, a bez grupy assigned).
 * Błąd odczytu nie gubi drugiego źródła (ADR-0093: brak danych = funkcja włączona).
 */
function userPilgrimageScope(app, auth, role) {
  var groupId = ''
  try {
    groupId = String(groupIdFor(app, auth) || '')
  } catch (_err) {
    groupId = ''
  }
  var groupPilgrimage = ''
  if (groupId) {
    try {
      groupPilgrimage = String(app.findRecordById('groups', groupId).getString('pilgrimage') || '')
    } catch (_err2) {
      /* brak grupy = bez jej pielgrzymki */
    }
  }
  var assigned = ''
  try {
    assigned = String(auth.getString('assigned_pilgrimage') || '')
  } catch (_err3) {
    assigned = ''
  }
  var pilgrimageId = role === 'opiekun' ? (groupId ? groupPilgrimage || assigned : assigned) : assigned
  return {
    groupId: groupId,
    groupPilgrimage: groupPilgrimage,
    assigned: assigned,
    pilgrimageId: pilgrimageId,
  }
}

/**
 * Wyłączone funkcje użytkownika: pielgrzym — grupa z zapisu na `assigned_pilgrimage`
 * i flaga czatu tej pielgrzymki; opiekun — `guardian_group` (lub `assigned_pilgrimage`
 * bez grupy) i flaga czatu pielgrzymki grupy. Superadmin, admin, superuser, konta
 * techniczne i anonim: []. Brak danych lub błąd jednego odczytu nie gubi flag z drugiego
 * źródła (ADR-0093: brak danych = funkcja włączona).
 */
function disabledFeaturesFor(app, auth) {
  if (!auth) return []
  try {
    if (auth.collection().name !== 'users' || auth.getBool('is_superadmin')) return []
  } catch (_err) {
    return []
  }
  var role = ''
  try {
    role = String(auth.getString('role') || '')
  } catch (_err2) {
    return []
  }
  if (role !== 'user' && role !== 'opiekun') return []

  var out = []
  var scope = userPilgrimageScope(app, auth, role)
  if (scope.groupId) {
    try {
      var list = app.findRecordById('groups', scope.groupId).getStringSlice('disabled_features') || []
      for (var i = 0; i < list.length; i++) pushUnique(out, String(list[i]))
    } catch (_err4) {
      /* brak grupy = bez jej flag */
    }
  }
  if (isPilgrimageChatDisabled(app, scope.pilgrimageId)) pushUnique(out, 'chat')
  return out
}

/**
 * ADR-0117: czy czat jest wyłączony dla pielgrzymki użytkownika (jak w disabledFeaturesFor).
 * Admin też dostaje komunikat o pielgrzymce; superadmin i konta techniczne bez zmian.
 */
function pilgrimageChatOffFor(app, auth) {
  if (!auth) return false
  try {
    if (auth.collection().name !== 'users' || auth.getBool('is_superadmin')) return false
  } catch (_err) {
    return false
  }
  var role = ''
  try {
    role = String(auth.getString('role') || '')
  } catch (_err2) {
    return false
  }
  if (role !== 'user' && role !== 'opiekun' && role !== 'admin') return false
  return isPilgrimageChatDisabled(app, userPilgrimageScope(app, auth, role).pilgrimageId)
}

/** Komunikat odmowy: wyłączony czat pielgrzymki mówi o pielgrzymce, flaga grupy o grupie. */
function denialMessageFor(app, auth, feature) {
  if (String(feature || '') === 'chat' && pilgrimageChatOffFor(app, auth)) return CHAT_OFF_MESSAGE
  return DENIED_MESSAGE
}

function isFeatureBlocked(app, auth, feature) {
  if (!feature) return false
  return disabledFeaturesFor(app, auth).indexOf(feature) >= 0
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

function readString(record, name) {
  try {
    return String(record.getString(name) || '')
  } catch (_err) {
    return ''
  }
}

function roomPilgrimage(app, roomId) {
  if (!roomId) return ''
  try {
    return readString(app.findRecordById('chat_rooms', roomId), 'pilgrimage')
  } catch (_err) {
    return ''
  }
}

function pilgrimageForChatRecord(app, collection, record) {
  var roomId = readString(record, 'room')
  var pilgrimage = ''
  if (collection === 'chat_rooms') {
    pilgrimage = readString(record, 'pilgrimage')
  } else if (collection === 'chat_poll_votes') {
    try {
      var poll = app.findRecordById('chat_polls', readString(record, 'poll'))
      pilgrimage = roomPilgrimage(app, readString(poll, 'room'))
    } catch (_err) {
      pilgrimage = ''
    }
  } else if (collection === 'chat_reactions') {
    try {
      var message = app.findRecordById('chat_messages', readString(record, 'message'))
      pilgrimage = roomPilgrimage(app, readString(message, 'room'))
    } catch (_err2) {
      pilgrimage = ''
    }
  } else if (collection === 'chat_attendance_entries') {
    pilgrimage = roomPilgrimage(app, roomId)
    if (!pilgrimage) {
      var checkId = readString(record, 'check')
      if (checkId) {
        try {
          var check = app.findRecordById('chat_attendance_checks', checkId)
          pilgrimage = readString(check, 'pilgrimage') || roomPilgrimage(app, readString(check, 'room'))
        } catch (_err3) {
          pilgrimage = ''
        }
      }
    }
  } else {
    pilgrimage = roomPilgrimage(app, roomId)
  }
  if (!pilgrimage) pilgrimage = readString(record, 'pilgrimage')
  return pilgrimage
}

/** ADR-0117: blokada tworzenia treści czatu w pielgrzymce z `chat_disabled` (każda rola). */
function isChatCreateBlocked(app, collection, record) {
  if (!record) return false
  var name = String(collection || '')
  if (CHAT_CREATE_COLLECTIONS.indexOf(name) < 0) return false
  var pilgrimage = ''
  try {
    pilgrimage = pilgrimageForChatRecord(app, name, record)
  } catch (_err) {
    return false
  }
  return isPilgrimageChatDisabled(app, pilgrimage)
}

/**
 * ADR-0117: odbiorcy push, którym czat jest wyłączony. Dwa zapytania z filtrami relacyjnymi
 * zamiast łańcuchów OR budowanych z list id (limit wyrażeń filtra PocketBase):
 * użytkownicy (przypisana pielgrzymka / grupa opiekuna) i uczestnicy grup z wyłączonym czatem
 * we własnej przypisanej pielgrzymce. Superadmin nigdy nie jest wykluczany.
 * `candidateIds` ogranicza wynik do faktycznych odbiorców wiadomości, pytanych partiami po
 * `CHAT_OFF_CHUNK` id (każde id to jedno wiązane wyrażenie filtra). Bez listy zachowanie
 * sprzed optymalizacji. Błąd odczytu = brak wykluczenia (ADR-0093).
 */
var CHAT_OFF_CHUNK = 50
var CHAT_OFF_USERS_FILTER =
  'is_superadmin != true && (' +
  '(role = "user" && assigned_pilgrimage.chat_disabled = true) || ' +
  '(role = "opiekun" && guardian_group != "" && (guardian_group.pilgrimage.chat_disabled = true || guardian_group.disabled_features:each ?= "chat")) || ' +
  '(role = "opiekun" && guardian_group = "" && assigned_pilgrimage.chat_disabled = true))'
// `:each ?=` zamiast `?=`: PocketBase 0.40.5 nie dopasowuje pola wielowartościowego bez `:each`
// (sprawdzone na żywym serwerze: `disabled_features ?= "chat"` zwraca 0 wierszy).
var CHAT_OFF_PARTICIPANTS_FILTER =
  'status != "cancelled" && user.role = "user" && user.is_superadmin != true && ' +
  'pilgrimage = user.assigned_pilgrimage && group.disabled_features:each ?= "chat"'

/** `(pole = {:pref0} || ...)` z wiązanymi parametrami - jedno id to jedno wyrażenie. */
function candidateFilter(field, ids, prefix) {
  var parts = []
  var params = {}
  for (var i = 0; i < ids.length; i++) {
    var key = prefix + i
    parts.push(field + ' = {:' + key + '}')
    params[key] = ids[i]
  }
  return { expression: '(' + parts.join(' || ') + ')', params: params }
}

function chatOffRecipientIds(app, pilgrimageId, candidateIds) {
  var out = {}
  if (!String(pilgrimageId || '')) return out
  var candidates = null
  if (Array.isArray(candidateIds)) {
    candidates = []
    for (var c = 0; c < candidateIds.length; c++) {
      var candidate = String(candidateIds[c] || '')
      if (candidate && candidates.indexOf(candidate) < 0) candidates.push(candidate)
    }
    if (!candidates.length) return out
  }
  // Partie najwyżej 50 id; bez listy jedna „partia” bez ograniczenia (stare wywołania).
  var chunks = []
  if (candidates) {
    for (var start = 0; start < candidates.length; start += CHAT_OFF_CHUNK)
      chunks.push(candidates.slice(start, start + CHAT_OFF_CHUNK))
  } else {
    chunks.push(null)
  }
  for (var h = 0; h < chunks.length; h++) {
    var chunk = chunks[h]
    var userFilter = CHAT_OFF_USERS_FILTER
    var participantsFilter = CHAT_OFF_PARTICIPANTS_FILTER
    var userParams = {}
    var participantsParams = {}
    if (chunk) {
      var userIds = candidateFilter('id', chunk, 'cu')
      var participantIds = candidateFilter('user', chunk, 'cp')
      userFilter += ' && ' + userIds.expression
      userParams = userIds.params
      participantsFilter += ' && ' + participantIds.expression
      participantsParams = participantIds.params
    }
    try {
      var users = app.findRecordsByFilter('users', userFilter, '', 0, 0, userParams) || []
      for (var u = 0; u < users.length; u++) out[String(users[u].id)] = true
    } catch (_err) {
      /* brak danych = brak wykluczenia */
    }
    try {
      var parts =
        app.findRecordsByFilter('participants', participantsFilter, '', 0, 0, participantsParams) || []
      for (var p = 0; p < parts.length; p++) out[String(parts[p].getString('user') || '')] = true
    } catch (_err2) {
      /* brak danych = brak wykluczenia */
    }
  }
  delete out['']
  if (candidates) {
    for (var key in out) {
      if (candidates.indexOf(key) < 0) delete out[key]
    }
  }
  return out
}

/** ADR-0117: usuwa niewysłane push czatu pokoi pielgrzymki; błąd nie rzuca. */
function deleteUnsentChatPushForPilgrimage(app, pilgrimageId) {
  var id = String(pilgrimageId || '')
  if (!id) return 0
  var deleted = 0
  try {
    var rooms = app.findRecordsByFilter('chat_rooms', 'pilgrimage = {:pg}', '', 0, 0, { pg: id }) || []
    for (var i = 0; i < rooms.length; i++) {
      try {
        var rows =
          app.findRecordsByFilter('chat_push_outbox', 'room = {:room} && sent_at = ""', '', 0, 0, {
            room: String(rooms[i].id || ''),
          }) || []
        for (var j = 0; j < rows.length; j++) {
          try {
            app.delete(rows[j])
            deleted++
          } catch (_err) {
            /* pomiń wiersz */
          }
        }
      } catch (_err2) {
        /* pomiń pokój */
      }
    }
  } catch (_err3) {
    return deleted
  }
  return deleted
}

module.exports = {
  DENIED_MESSAGE: DENIED_MESSAGE,
  CHAT_OFF_MESSAGE: CHAT_OFF_MESSAGE,
  CHAT_CREATE_COLLECTIONS: CHAT_CREATE_COLLECTIONS,
  FEATURE_COLLECTIONS: Object.keys(COLLECTION_FEATURES),
  featureForCollection: featureForCollection,
  featuresForPath: featuresForPath,
  featureForTopic: featureForTopic,
  isPilgrimageChatDisabled: isPilgrimageChatDisabled,
  disabledFeaturesFor: disabledFeaturesFor,
  denialMessageFor: denialMessageFor,
  isFeatureBlocked: isFeatureBlocked,
  isPathBlocked: isPathBlocked,
  isChatCreateBlocked: isChatCreateBlocked,
  chatOffRecipientIds: chatOffRecipientIds,
  deleteUnsentChatPushForPilgrimage: deleteUnsentChatPushForPilgrimage,
}
