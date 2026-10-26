// B-10 (krok 11): użytkownik nie zmienia sobie roli, e-maila ani flagi verified.
// Działa wewnątrz callbacka (JSVM nie widzi deklaracji z góry pliku).
// B-10: create — wymuszamy rolę user dla samodzielnej rejestracji.
// Bez tego createRule='' (B-06) pozwalałby nadać sobie rolę admina
// bezpośrednim POST-em (update jest chroniony poniżej, create też musi być).
onRecordCreateRequest((e) => {
  // Rozstrzyganie kolekcji przez rekord (e.collection.name bywa nieczytelne w goja).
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
  if (isSU) {
    e.next()
    return
  }
  let role = ''
  try {
    role = String(e.record.get('role') || '')
  } catch (err) {}
  let requesterRole = ''
  try {
    const info = e.requestInfo()
    const a = e.auth || (info && info.auth)
    if (a) requesterRole = String(a.get('role') || '')
  } catch (err) {}
  // Admin (i superuser powyżej) może nadawać role; reszta zawsze dostaje user.
  if (requesterRole !== 'admin' && role !== 'user') {
    try {
      e.record.set('role', 'user')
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
  // ApiError(403, ...) — sprawdzony konstruktor (ForbiddenError rzuca TypeError w JSVM).
  const fail = () => {
    throw new ApiError(403, 'Nie możesz zmienić tej informacji w swoim koncie.')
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
  if (isSU) {
    e.next()
    return
  }
  const role = (() => {
    try {
      return authRec ? String(authRec.get('role') || '') : ''
    } catch (err) {
      return ''
    }
  })()
  if (role === 'admin') {
    e.next()
    return
  }
  // Zwykły użytkownik: role, email, verified niezmienne.
  const rec = e.record
  let stored = null
  try {
    stored = $app.findRecordById('users', String(rec.id))
  } catch (err) {
    stored = null
  }
  if (stored) {
    const get = (r, n) => {
      try {
        return String(r.get(n) === null || r.get(n) === undefined ? '' : r.get(n))
      } catch (err) {
        return ''
      }
    }
    for (const n of ['role', 'email', 'verified']) {
      if (get(rec, n) !== get(stored, n)) {
        fail()
      }
    }
  }
  e.next()
}, 'users')
