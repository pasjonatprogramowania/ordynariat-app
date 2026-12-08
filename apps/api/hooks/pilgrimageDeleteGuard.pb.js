// E3-06: usunięcie pielgrzymki tylko gdy nie ma treści; inaczej archiwizacja.
// PocketBase zwracał techniczny 400 o required relation, niezrozumiały dla
// organizatora. Hook daje konkretny komunikat, a UI pokazuje go dzięki
// serverMessage w warstwie danych.
console.log('HOOKLOAD pilgrimageDeleteGuard.pb.js')

onRecordDeleteRequest((e) => {
  const id = String((e.record && e.record.id) || '')
  if (!id) {
    e.next()
    return
  }
  const collections = [
    'songs',
    'prayers',
    'plan_days',
    'events',
    'map_points',
    'map_routes',
    'news',
    'pilgrimage_documents',
    'people',
    'groups',
    'participants',
    'chat_rooms',
    'recording_categories',
  ]
  for (const collection of collections) {
    let found = false
    try {
      const rows = $app.findRecordsByFilter(collection, 'pilgrimage = {:id}', '', 1, 0, { id: id })
      found = !!(rows && rows.length > 0)
    } catch (err) {
      found = false
    }
    if (found) {
      throw new BadRequestError('Ta pielgrzymka ma treść lub uczestników. Zamiast usuwać, użyj archiwizacji.')
    }
  }
  e.next()
}, 'pilgrimages')
