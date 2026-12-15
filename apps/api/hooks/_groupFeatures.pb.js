// ADR-0095 (#529): API odmawia funkcji wyłączonych w `groups.disabled_features` (ADR-0093).
// Mapowanie funkcja → kolekcje/trasy i wyznaczanie grupy użytkownika: lib/groupFeatures.js.
// Trasy własne czatu i asystenta sprawdzają flagę na początku handlera (routerAdd).
// Podkreślnik w nazwie: PocketBase ładuje pliki hooków alfabetycznie, a hooki tego samego
// zdarzenia wykonują się w kolejności rejestracji — odmowa ma zadziałać przed hookami
// walidacji i skutkami ubocznymi (np. czatu, idempotencji, rejestru dostępu).
//
// UWAGA JSVM: callbacki nie widzą deklaracji z góry pliku (zob. recordingsScope.pb.js),
// więc każdy handler ładuje bibliotekę sam. Lista kolekcji jest potrzebna tylko przy rejestracji.

// REST rekordów (także /api/batch) i pobieranie plików kolekcji funkcji.
const groupFeatureRecordGuard = (e) => {
  const lib = require(`${__hooks}/lib/groupFeatures.js`)
  const feature = lib.featureForCollection(e.collection && e.collection.name)
  if (!feature) return e.next()
  let auth = e.auth || null
  if (!auth) {
    try {
      const info = e.requestInfo()
      auth = (info && info.auth) || null
    } catch (_err) {
      auth = null
    }
  }
  if (lib.isFeatureBlocked($app, auth, feature)) throw new ForbiddenError(lib.DENIED_MESSAGE)
  return e.next()
}

const groupFeatureCollections = require(`${__hooks}/lib/groupFeatures.js`).FEATURE_COLLECTIONS
onRecordsListRequest(groupFeatureRecordGuard, ...groupFeatureCollections)
onRecordViewRequest(groupFeatureRecordGuard, ...groupFeatureCollections)
onRecordCreateRequest(groupFeatureRecordGuard, ...groupFeatureCollections)
onRecordUpdateRequest(groupFeatureRecordGuard, ...groupFeatureCollections)
onRecordDeleteRequest(groupFeatureRecordGuard, ...groupFeatureCollections)
onFileDownloadRequest(groupFeatureRecordGuard, ...groupFeatureCollections)

// Realtime: odmowa subskrypcji tematu kolekcji wyłączonej funkcji. Subskrypcja założona
// przed wyłączeniem funkcji trwa do ponownego połączenia (ADR-0095, konsekwencje).
onRealtimeSubscribeRequest((e) => {
  const lib = require(`${__hooks}/lib/groupFeatures.js`)
  const topics = e.subscriptions || []
  for (let i = 0; i < topics.length; i++) {
    const feature = lib.featureForTopic(topics[i])
    if (feature && lib.isFeatureBlocked($app, e.auth, feature)) {
      throw new ForbiddenError(lib.DENIED_MESSAGE)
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
