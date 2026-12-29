// #974: rekordu nie przenosi się do innej pielgrzymki. `updateRule` ocenia rekord
// sprzed zmiany, więc bez tego hooka admin A zapisałby własny rekord w pielgrzymce B.
// Przenosić mogą tylko superadmin aplikacji i superuser PocketBase.
//
// Poza listą: `users` (users-guard.pb.js), `chat_pins` (chatPins.pb.js) oraz
// `chat_rooms` i `push_outbox` (reguły dopuszczają tylko superadmina i push_worker).
// Kompletność listy pilnuje tests/integration/pilgrimage-field-immutable.test.mjs.
//
// UWAGA JSVM: callbacki nie widzą deklaracji z góry pliku (zob. recordingsScope.pb.js).

onRecordUpdateRequest(
  (e) => {
    const target = e.record.getString('pilgrimage')
    if (target === e.record.original().getString('pilgrimage')) return e.next()
    if (e.hasSuperuserAuth() || (e.auth && e.auth.getBool('is_superadmin'))) return e.next()
    throw new BadRequestError('Nie można przenieść rekordu do innej pielgrzymki.')
  },
  'songs',
  'prayers',
  'plan_days',
  'events',
  'map_points',
  'map_routes',
  'news',
  'people',
  'pilgrimage_documents',
  'drive_links',
  'groups',
  'participants',
  'recording_categories',
  'user_points',
  'favorites',
)

// Subskrypcja push legalnie zmienia pielgrzymkę (upsert po `endpoint`), ale tylko na wartość
// dozwoloną przez createRule. Inaczej pielgrzym A dostawałby powiadomienia pielgrzymki B.
onRecordUpdateRequest((e) => {
  const target = e.record.getString('pilgrimage')
  if (!target || target === e.record.original().getString('pilgrimage')) return e.next()
  if (e.hasSuperuserAuth()) return e.next()
  const auth = e.auth
  if (
    auth &&
    (auth.getBool('is_superadmin') ||
      auth.getBool('demo_all_pilgrimages') ||
      target === auth.getString('assigned_pilgrimage'))
  ) {
    return e.next()
  }
  throw new BadRequestError('Subskrypcja powiadomień dotyczy innej pielgrzymki.')
}, 'push_subscriptions')
