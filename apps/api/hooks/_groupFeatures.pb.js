// ADR-0095 (#529): API odmawia funkcji wyłączonych w `groups.disabled_features` (ADR-0093).
// Mapowanie funkcja → kolekcje/trasy i wyznaczanie grupy użytkownika: lib/groupFeatures.js.
// Podkreślnik w nazwie: PocketBase ładuje pliki hooków alfabetycznie, a hooki tego samego
// zdarzenia wykonują się w kolejności rejestracji — odmowa ma zadziałać przed hookami
// walidacji i skutkami ubocznymi (np. czatu, idempotencji, rejestru dostępu).
//
// UWAGA JSVM: callbacki nie widzą deklaracji z góry pliku (zob. recordingsScope.pb.js),
// więc każdy handler ładuje bibliotekę sam.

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

onRecordsListRequest(groupFeatureRecordGuard)
onRecordViewRequest(groupFeatureRecordGuard)
onRecordCreateRequest(groupFeatureRecordGuard)
onRecordUpdateRequest(groupFeatureRecordGuard)
onRecordDeleteRequest(groupFeatureRecordGuard)
onFileDownloadRequest(groupFeatureRecordGuard)

// Trasy własne czatu i asystenta (routerAdd). Middleware globalny działa po wczytaniu tokenu.
routerUse((e) => {
  const lib = require(`${__hooks}/lib/groupFeatures.js`)
  const feature = lib.featureForPath(e.request.url.path)
  if (feature && lib.isFeatureBlocked($app, e.auth, feature)) {
    throw new ForbiddenError(lib.DENIED_MESSAGE)
  }
  return e.next()
})

// Realtime: odmowa subskrypcji tematu kolekcji wyłączonej funkcji.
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

// Realtime: funkcję wyłączono po subskrypcji — zdarzenie nie trafia do klienta.
onRealtimeMessageSend((e) => {
  const lib = require(`${__hooks}/lib/groupFeatures.js`)
  const feature = lib.featureForTopic(e.message && e.message.name)
  if (feature) {
    let auth = null
    try {
      auth = e.client.get('auth') || null
    } catch (_err) {
      auth = null
    }
    if (lib.isFeatureBlocked($app, auth, feature)) return
  }
  return e.next()
})
