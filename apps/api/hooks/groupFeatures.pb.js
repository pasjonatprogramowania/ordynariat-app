// ADR-0095 (#529): API odmawia funkcji wyłączonych w `groups.disabled_features` (ADR-0093).
// Mapowanie funkcja → kolekcje/trasy i wyznaczanie grupy użytkownika: lib/groupFeatures.js.
// Trasy własne czatu sprawdzają flagę na początku handlera (routerAdd).
// Kolejność względem hooków z innych plików nie jest gwarantowana; zapis i tak wymaga
// przejścia przez ten hook przed e.next() kończącym łańcuch, więc odmowa blokuje zapis.
//
// UWAGA JSVM: callbacki nie widzą deklaracji z góry pliku (zob. recordingsScope.pb.js),
// więc każdy handler ładuje bibliotekę sam. Lista kolekcji jest potrzebna tylko przy rejestracji.

// REST rekordów (także /api/batch) i pobieranie plików kolekcji funkcji.
const groupFeatureRecordGuard = (e) => {
  const lib = require(`${__hooks}/lib/groupFeatures.js`)
  const feature = lib.featureForCollection(e.collection && e.collection.name)
  if (!feature) return e.next()
  let auth = e.auth || null
  let info = null
  if (!auth) {
    try {
      info = e.requestInfo()
      auth = (info && info.auth) || null
    } catch (_err) {
      auth = null
    }
  }
  // Pobieranie pliku z tokenem w query stringu nie ustawia e.auth; błędny token zostaje anonimowym żądaniem.
  if (!auth && info && info.query && info.query.token) {
    try {
      auth = $app.findAuthRecordByToken(String(info.query.token), 'file')
    } catch (_err) {
      auth = null
    }
  }
  if (lib.isFeatureBlocked($app, auth, feature))
    throw new ForbiddenError(lib.denialMessageFor($app, auth, feature))
  return e.next()
}

const groupFeatureLib = require(`${__hooks}/lib/groupFeatures.js`)
const groupFeatureCollections = groupFeatureLib.FEATURE_COLLECTIONS
// Idempotencja zapisów offline: pierwszy hook żądania rezerwuje klucz i opakowuje resztę
// łańcucha (także e.next()), więc kolejność ładowania hooków nie zamienia ponowienia w 400.
// Guard w tym pliku pilnuje też przełącznika czatu: zakończone ponowienie dostaje 200,
// a jeszcze nieutworzony rekord nadal kończy się 403.
onRecordCreateRequest(
  (e) => {
    let info = null
    try {
      info = e.requestInfo()
    } catch (_err) {}
    return require(`${__hooks}/lib/idempotency.js`).guard(e, info, () => e.next())
  },
  'participants',
  'chat_messages',
  'chat_polls',
  'chat_reactions',
  'chat_poll_votes',
)
onRecordsListRequest(groupFeatureRecordGuard, ...groupFeatureCollections)
onRecordViewRequest(groupFeatureRecordGuard, ...groupFeatureCollections)
onRecordCreateRequest(groupFeatureRecordGuard, ...groupFeatureCollections)
onRecordUpdateRequest(groupFeatureRecordGuard, ...groupFeatureCollections)
onRecordDeleteRequest(groupFeatureRecordGuard, ...groupFeatureCollections)
onFileDownloadRequest(groupFeatureRecordGuard, ...groupFeatureCollections)

// ADR-0117: wyłączony czat pielgrzymki blokuje tworzenie treści czatu każdej roli,
// także superadminowi. Odczyt, aktualizacje preferencji i usuwanie zostają dozwolone.
const chatPilgrimageCreateGuard = (e) => {
  const lib = require(`${__hooks}/lib/groupFeatures.js`)
  if (lib.isChatCreateBlocked($app, e.collection && e.collection.name, e.record)) {
    throw new ForbiddenError(lib.CHAT_OFF_MESSAGE)
  }
  return e.next()
}
onRecordCreateRequest(chatPilgrimageCreateGuard, ...groupFeatureLib.CHAT_CREATE_COLLECTIONS)

// ADR-0117: wyłączenie czatu pielgrzymki czyści niewysłane powiadomienia push jej pokoi.
// Najpierw reszta łańcucha; błąd czyszczenia nie może przerwać zapisu pielgrzymki.
onRecordAfterUpdateSuccess((e) => {
  e.next()
  try {
    const lib = require(`${__hooks}/lib/groupFeatures.js`)
    const record = e.record
    const original = typeof record.original === 'function' ? record.original() : null
    const wasDisabled = original ? !!original.getBool('chat_disabled') : false
    if (!wasDisabled && record.getBool('chat_disabled')) {
      lib.deleteUnsentChatPushForPilgrimage($app, String(record.id || ''))
    }
  } catch (_err) {
    /* czyszczenie kolejki nie może blokować zapisu pielgrzymki */
  }
}, 'pilgrimages')

// Realtime: odmowa subskrypcji tematu kolekcji wyłączonej funkcji. Subskrypcja założona
// przed wyłączeniem funkcji trwa do ponownego połączenia (ADR-0095, konsekwencje).
onRealtimeSubscribeRequest((e) => {
  const lib = require(`${__hooks}/lib/groupFeatures.js`)
  const topics = e.subscriptions || []
  for (let i = 0; i < topics.length; i++) {
    const feature = lib.featureForTopic(topics[i])
    if (feature && lib.isFeatureBlocked($app, e.auth, feature)) {
      throw new ForbiddenError(lib.denialMessageFor($app, e.auth, feature))
    }
  }
  return e.next()
})

// `expand` z innej kolekcji (np. pilgrimages?expand=drive_links_via_pilgrimage) i zdarzenia
// realtime nie przechodzą przez hooki żądań rekordów — przy wzbogacaniu odpowiedzi ukrywamy
// wszystkie pola rekordu wyłączonej funkcji poza `id`.
onRecordEnrich(
  (e) => {
    const lib = require(`${__hooks}/lib/groupFeatures.js`)
    const collection = e.record.collection()
    const feature = lib.featureForCollection(collection.name)
    const auth = (e.requestInfo && e.requestInfo.auth) || null
    if (feature && lib.isFeatureBlocked($app, auth, feature)) {
      const names = []
      const fields = collection.fields
      for (let i = 0; i < fields.length; i++) {
        const name = fields[i].getName()
        if (name !== 'id') names.push(name)
      }
      e.record.hide(...names)
    }
    return e.next()
  },
  ...groupFeatureCollections,
)
