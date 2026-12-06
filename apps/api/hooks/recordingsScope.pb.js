// Nagrania (ADR-0065): admin zmienia nagrania i oryginały tylko we własnej
// pielgrzymce. Reguła `updateRule` ocenia rekord sprzed zmiany, więc samo
// przeniesienie do cudzej kategorii (albo podpięcie oryginału do cudzego
// nagrania) przeszłoby regułę. Ten hook sprawdza nowe wartości przed zapisem.
// Superadmin i konto `media_worker` są poza zakresem (ich reguły na to pozwalają).
// Pielgrzym i anonim: reguły kolekcji już odrzucają zapis, hook ich nie rusza.
//
// UWAGA JSVM: callbacki nie widzą parametrów fabryki ani deklaracji z góry pliku
// (zob. accessLog.pb.js), więc wszystko potrzebne jest wyliczane w środku.

const recordingScopeGuard = (e) => {
  const info = e.requestInfo()
  const auth = e.auth || (info && info.auth) || null
  if (!auth) return e.next()
  // Superadmin aplikacji (users.is_superadmin) zarządza kategoriami wspólnymi.
  if (auth.getBool('is_superadmin')) return e.next()
  if (String(auth.collection().name) !== 'users' || auth.getString('role') !== 'admin') return e.next()

  const ownPilgrimage = auth.getString('assigned_pilgrimage')
  const collectionName = String(e.record.collection().name)
  let categoryId = ''
  if (collectionName === 'recordings') {
    categoryId = e.record.getString('category')
  } else {
    const recordingId = e.record.getString('recording')
    if (recordingId) categoryId = $app.findRecordById('recordings', recordingId).getString('category')
  }
  const pilgrimage = categoryId
    ? $app.findRecordById('recording_categories', categoryId).getString('pilgrimage')
    : null
  if (!ownPilgrimage || pilgrimage !== ownPilgrimage) {
    throw new BadRequestError('Nagranie należy do innej pielgrzymki.')
  }
  return e.next()
}

onRecordCreateRequest(recordingScopeGuard, 'recordings', 'recording_sources')
onRecordUpdateRequest(recordingScopeGuard, 'recordings', 'recording_sources')
