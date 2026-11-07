// ADR-0037: spójność trasy `map_routes` - końce muszą być różne i należeć
// do tej samej pielgrzymki co trasa. Reguły API tego nie wyrażą (porównanie
// pól dwóch rekordów), więc sprawdza to hook. Wszystko wewnątrz callbacków
// (JSVM nie widzi deklaracji z góry pliku).
const mapRouteRulesHandler = () => (e) => {
  let cname = ''
  try {
    if (e.collection) cname = String(e.collection.name || '')
  } catch (collErr) {}
  if (cname !== 'map_routes') {
    e.next()
    return
  }
  const fail = (msg) => {
    throw new BadRequestError(msg)
  }
  const isSU = (() => {
    try {
      if (typeof e.hasSuperuserAuth === 'function') return !!e.hasSuperuserAuth()
    } catch (err) {}
    return false
  })()
  // Superuser (seed, testy, devops) omija reguły biznesowe.
  if (isSU) {
    e.next()
    return
  }

  const rec = e.record
  const get = (name) => {
    try {
      return rec.get(name)
    } catch (err) {
      return null
    }
  }
  const str = (v) => (v === null || v === undefined ? '' : String(v))

  const pilgrimageId = str(get('pilgrimage'))
  const fromId = str(get('from'))
  const toId = str(get('to'))
  if (!pilgrimageId) fail('Wybierz pielgrzymkę.')
  if (!fromId || !toId) fail('Trasa musi łączyć dwa punkty mapy.')
  if (fromId === toId) fail('Początek i koniec trasy muszą być różne.')

  let fromPoint = null
  let toPoint = null
  try {
    fromPoint = $app.findRecordById('map_points', fromId)
  } catch (err) {
    fromPoint = null
  }
  try {
    toPoint = $app.findRecordById('map_points', toId)
  } catch (err) {
    toPoint = null
  }
  if (!fromPoint || !toPoint) fail('Wybrany punkt mapy nie istnieje.')
  let fromPilgrimage = ''
  let toPilgrimage = ''
  try {
    fromPilgrimage = String(fromPoint.get('pilgrimage') || '')
  } catch (err) {}
  try {
    toPilgrimage = String(toPoint.get('pilgrimage') || '')
  } catch (err) {}
  if (fromPilgrimage !== pilgrimageId || toPilgrimage !== pilgrimageId) {
    fail('Oba punkty muszą należeć do tej samej pielgrzymki co trasa.')
  }

  e.next()
}

onRecordCreateRequest(mapRouteRulesHandler(), 'map_routes')
onRecordUpdateRequest(mapRouteRulesHandler(), 'map_routes')
