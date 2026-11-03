// Ochrona kont użytkowników:
// - zwykły użytkownik nie zmienia roli, e-maila, flagi verified, przypisania
//   do pielgrzymki ani flagi superadministratora,
// - administrator pielgrzymki może przypisać konto tylko do swojej pielgrzymki
//   i nie może zmieniać ról ani flagi superadministratora,
// - superadministrator może wszystko, ale w systemie może istnieć tylko jedno
//   takie konto.
// JSVM: wszystkie deklaracje pomocnicze muszą być wewnątrz callbacków.
console.log('HOOKLOAD users-guard.pb.js')

onRecordCreateRequest((e) => {
  let cname = ''
  try {
    if (e.collection) cname = String(e.collection.name || '')
  } catch (collErr) {}
  if (cname !== 'users') {
    try {
      const ucol = $app.findCollectionByNameOrId('users')
      const rid = String(
        (e.record && typeof e.record.collection === 'function' && e.record.collection().id) || '',
      )
      cname = rid && String(ucol.id) === rid ? 'users' : 'other'
    } catch (collErr2) {
      if (cname !== '') {
        e.next()
        return
      }
      cname = 'other'
    }
  }
  if (cname !== 'users') {
    e.next()
    return
  }

  let isSU = false
  try {
    if (typeof e.hasSuperuserAuth === 'function') isSU = !!e.hasSuperuserAuth()
  } catch (err) {}
  // Superadministrator aplikacji (rola `admin` + is_superadmin) też może
  // tworzyć konta i zarządzać nimi.
  let isAppSuper = false
  try {
    const info = e.requestInfo()
    const a = e.auth || (info && info.auth)
    isAppSuper = Boolean(a && a.get('is_superadmin') === true)
  } catch (err) {}

  let requestedSuper = false
  try {
    requestedSuper = e.record.get('is_superadmin') === true
  } catch (err) {}
  if (requestedSuper) {
    let other = null
    try {
      const rows = $app.findRecordsByFilter('users', 'is_superadmin = true', '', 1, 0)
      other = rows && rows.length > 0 ? rows[0] : null
    } catch (err) {
      other = null
    }
    if (other) throw new ApiError(403, 'Może istnieć tylko jedno konto superadministratora.')
  }

  if (!isSU && !isAppSuper) {
    // Samodzielna rejestracja i admin bez uprawnień superadministratora nie
    // mogą nadać roli ani przypisać pielgrzymki.
    try {
      e.record.set('role', 'user')
      e.record.set('assigned_pilgrimage', '')
      e.record.set('is_superadmin', false)
      e.record.set('demo_all_pilgrimages', false)
    } catch (err) {}
  }
  e.next()
}, 'users')

onRecordUpdateRequest((e) => {
  try {
    const cname = String((e.collection && (e.collection.name || e.collection)) || '')
    if (cname !== '' && cname !== 'users') {
      e.next()
      return
    }
  } catch (collErr) {}

  const fail = () => {
    throw new ApiError(403, 'Nie możesz zmienić tej informacji w tym koncie.')
  }
  const info = (() => {
    try {
      return e.requestInfo()
    } catch (err) {
      return null
    }
  })()
  const authRec = e.auth || (info && info.auth) || null
  const isSU = (() => {
    try {
      if (typeof e.hasSuperuserAuth === 'function') return !!e.hasSuperuserAuth()
    } catch (err) {}
    return false
  })()

  const rec = e.record
  const get = (record, name) => {
    try {
      const value = record.get(name)
      return value === null || value === undefined ? '' : String(value)
    } catch (err) {
      return ''
    }
  }
  const stored = (() => {
    try {
      return $app.findRecordById('users', String(rec.id))
    } catch (err) {
      return null
    }
  })()

  const isAppSuper = authRec ? get(authRec, 'is_superadmin') === 'true' : false
  if (isSU || isAppSuper) {
    if (get(rec, 'is_superadmin') === 'true' && (!stored || get(stored, 'is_superadmin') !== 'true')) {
      let other = null
      try {
        const rows = $app.findRecordsByFilter('users', 'is_superadmin = true', '', 1, 0)
        other = rows && rows.length > 0 ? rows[0] : null
      } catch (err) {
        other = null
      }
      if (other) throw new ApiError(403, 'Może istnieć tylko jedno konto superadministratora.')
    }
    e.next()
    return
  }

  if (!stored || !authRec) fail()
  const requesterRole = get(authRec, 'role')

  if (requesterRole === 'admin') {
    if (get(rec, 'role') !== get(stored, 'role')) fail()
    if (get(rec, 'is_superadmin') !== get(stored, 'is_superadmin')) fail()
    // Flaga demo należy wyłącznie do hooka demo-login (ADR-0029).
    if (get(rec, 'demo_all_pilgrimages') !== get(stored, 'demo_all_pilgrimages')) fail()
    const ownPilgrimage = get(authRec, 'assigned_pilgrimage')
    const oldPilgrimage = get(stored, 'assigned_pilgrimage')
    const newPilgrimage = get(rec, 'assigned_pilgrimage')
    if (newPilgrimage !== oldPilgrimage) {
      // Admin może wyłącznie przypisać konto bez pielgrzymki do swojej.
      if (!(oldPilgrimage === '' && newPilgrimage === ownPilgrimage)) fail()
    }
    e.next()
    return
  }

  // Zwykły użytkownik: własny profil, ale bez zmian uprawnień i przypisania.
  for (const name of [
    'role',
    'email',
    'verified',
    'assigned_pilgrimage',
    'is_superadmin',
    'demo_all_pilgrimages',
  ]) {
    if (get(rec, name) !== get(stored, name)) fail()
  }
  e.next()
}, 'users')
