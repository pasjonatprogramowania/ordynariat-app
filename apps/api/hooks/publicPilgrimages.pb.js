// PR-01: publiczna lista pielgrzymek do zapisu.
//
// Reguła kolekcji `pilgrimages` dopuszcza odczyt tylko kontu przypisanemu
// (ADR-0026), więc gość nie zna żadnej pielgrzymki i nie może się zapisać.
// Ten endpoint zwraca wyłącznie opublikowane pielgrzymki i tylko pola potrzebne
// formularzowi: bez danych kontaktowych organizatora, limitu miejsc i tokenu ICS.
console.log('HOOKLOAD publicPilgrimages.pb.js')

routerAdd('GET', '/api/ordynariat/pilgrimages/public', (e) => {
  let rows = []
  try {
    rows = $app.findRecordsByFilter('pilgrimages', 'status = "published"', '-start_date', 100, 0) || []
  } catch (err) {
    return e.json(500, { message: 'Nie udało się wczytać pielgrzymek.' })
  }

  const items = []
  for (const rec of rows) {
    const get = (name) => {
      try {
        return String(rec.get(name) || '')
      } catch (err) {
        return ''
      }
    }
    items.push({
      id: String(rec.id),
      name: get('name'),
      slug: get('slug'),
      start_date: get('start_date'),
      end_date: get('end_date'),
      enrollment_open: rec.get('enrollment_open') === true,
      enrollment_opens_at: get('enrollment_opens_at'),
      enrollment_closes_at: get('enrollment_closes_at'),
      privacy_policy_url: get('privacy_policy_url'),
    })
  }

  return e.json(200, { items: items })
})
