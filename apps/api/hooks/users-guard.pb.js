// Ochrona kont użytkowników:
// - zwykły użytkownik nie zmienia roli, e-maila, flagi verified, przypisania
//   do pielgrzymki ani flagi superadministratora,
// - administrator pielgrzymki może przypisać konto tylko do swojej pielgrzymki
//   i nie może zmieniać ról ani flagi superadministratora — Z WYJĄTKIEM
//   zakładania/promowania opiekuna WYŁĄCZNIE w swojej pielgrzymce, z grupą
//   z tej pielgrzymki (rola słabsza od jego własnej; ADR-0042a),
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

  // Rola i przypisanie zgłaszającego (do scoped tworzenia opiekuna niżej).
  let requesterRole = ''
  let requesterPilgrimage = ''
  try {
    const rinfo = e.requestInfo()
    const rauth = e.auth || (rinfo && rinfo.auth) || null
    if (rauth) {
      try {
        requesterRole = String(rauth.get('role') || '')
      } catch (err) {}
      try {
        requesterPilgrimage = String(rauth.get('assigned_pilgrimage') || '')
      } catch (err) {}
    }
  } catch (err) {}

  const getReq = (name) => {
    try {
      return e.record.get(name)
    } catch (err) {
      return null
    }
  }
  const strReq = (v) => (v === null || v === undefined ? '' : String(v))

  // Losowe, nieudostępniane nikomu hasło dla kont zakładanych bez hasła
  // (panel nie zbiera haseł; logowanie odbywa się kodem OTP, a hasło
  // nigdy nie wraca w odpowiedziach API). Bez tego PocketBase odrzuca
  // utworzenie rekordu walidacją `password` (ADR-0042a).
  const ensurePassword = () => {
    try {
      const current = e.record.get('password')
      if (current) return
      const out = $security.randomString(40)
      e.record.set('password', out)
      e.record.set('passwordConfirm', out)
    } catch (err) {
      // Brak miejsca w storage albo inny błąd JSVM - rekord i tak nie
      // przejdzie walidacji; nie ma sensu przerywać z niejasnym błędem.
    }
  }

  if (!isSU && !isAppSuper) {
    // Konta zakładane bez hasła (panel nie zbiera haseł; logowanie odbywa się kodem OTP) dostają losowe, nieudostępniane hasło.
    ensurePassword()
    // Samodzielna rejestracja i admin bez uprawnień superadministratora nie
    // mogą nadać roli ani przypisać pielgrzymki i grupy opiekuna.
    // WYJĄTEK (ADR-0042a): administrator pielgrzymki P może założyć konto
    // opiekuna WYŁĄCZNIE ze swojej pielgrzymki (assigned_pilgrimage = P)
    // i z grupą z tej pielgrzymki. Rola opiekuna jest ściśle słabsza od
    // administratora (nie rusza kont admin, nie zmienia ról), więc to nie
    // jest eskalacja uprawnień — tylko delegowanie w dół.
    let guardianOk = false
    if (requesterRole === 'admin' && requesterPilgrimage && strReq(getReq('role')) === 'opiekun') {
      const wantPg = strReq(getReq('assigned_pilgrimage'))
      const wantGroup = strReq(getReq('guardian_group'))
      let groupPg = ''
      if (wantGroup) {
        try {
          groupPg = String($app.findRecordById('groups', wantGroup).get('pilgrimage') || '')
        } catch (err) {
          groupPg = ''
        }
      }
      if (wantPg === requesterPilgrimage && wantGroup && groupPg === requesterPilgrimage) {
        guardianOk = true
      } else {
        throw new ApiError(400, 'Opiekun musi być przypisany do grupy Twojej pielgrzymki.')
      }
    }
    // ADR-0044: administrator pielgrzymki P może założyć konto UCZESTNIKA
    // (role=user) w swojej pielgrzymce — funkcja jest nadawana na koncie,
    // a uczestnik ma się czym zalogować (OTP). Zakres nadal wymusza P.
    let participantOk = false
    if (requesterRole === 'admin' && requesterPilgrimage && strReq(getReq('role')) === 'user') {
      participantOk = true
    }
    if (guardianOk) {
      // Przy scoped tworzeniu flagi nadal ustawia wyłącznie serwer.
      try {
        e.record.set('is_superadmin', false)
        e.record.set('demo_all_pilgrimages', false)
      } catch (err) {}
    } else if (participantOk) {
      try {
        e.record.set('role', 'user')
        e.record.set('assigned_pilgrimage', requesterPilgrimage)
        e.record.set('guardian_group', '')
        e.record.set('is_superadmin', false)
        e.record.set('demo_all_pilgrimages', false)
      } catch (err) {}
    } else {
      try {
        e.record.set('role', 'user')
        e.record.set('assigned_pilgrimage', '')
        e.record.set('guardian_group', '')
        e.record.set('is_superadmin', false)
        e.record.set('demo_all_pilgrimages', false)
      } catch (err) {}
    }
  }
  if (!isSU) {
    // Weryfikację adresu ustawia wyłącznie zaufany kod OTP albo superuser
    // PocketBase. Żądanie HTTP nie może samo nadać `verified = true`.
    try {
      e.record.set('verified', false)
    } catch (err) {}
  }
  if (isSU || isAppSuper) {
    // Superadministrator (i jego odpowiednik aplikacyjny) też może założyć
    // konto bez hasła z panelu - losowe, nieudostępniane (logowanie kodem OTP).
    ensurePassword()
  }
  // ADR-0046: e-mail konta jest widoczny w panelu (Użytkownicy identyfikują
  // konto, Uczestnicy szukają istniejącego konta po adresie). Widoczność
  // ograniczają reguły list/view kolekcji.
  try {
    e.record.set('emailVisibility', true)
  } catch (err) {}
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
  const body = (info && info.body) || {}
  const sent = (name) => Object.prototype.hasOwnProperty.call(body, name)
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

  // ADR-0046: widoczność e-maila musi być włączona w panelach (Użytkownicy
  // identyfikują konto, Uczestnicy szukają konta po adresie). Wymuszamy przy
  // każdej udanej aktualizacji, żeby self-service nie wyłączył jej na stałe.
  const syncEmailVisibility = () => {
    try {
      e.record.set('emailVisibility', true)
    } catch (err) {}
  }

  const isAppSuper = authRec ? get(authRec, 'is_superadmin') === 'true' : false
  if (isSU || isAppSuper) {
    const wasSuper = stored && get(stored, 'is_superadmin') === 'true'
    const nowSuper = get(rec, 'is_superadmin') === 'true'
    if (nowSuper && !wasSuper) {
      let other = null
      try {
        const rows = $app.findRecordsByFilter('users', 'is_superadmin = true', '', 1, 0)
        other = rows && rows.length > 0 ? rows[0] : null
      } catch (err) {
        other = null
      }
      if (other) throw new ApiError(403, 'Może istnieć tylko jedno konto superadministratora.')
    }
    // Nie można zdegradować ostatniego superadministratora aplikacji.
    if (wasSuper && !nowSuper) {
      let supers = []
      try {
        supers = $app.findRecordsByFilter('users', 'is_superadmin = true', '', 2, 0)
      } catch (err) {
        supers = []
      }
      if (!supers || supers.length <= 1) {
        throw new ApiError(403, 'Nie można zdegradować ostatniego superadministratora.')
      }
    }
    syncEmailVisibility()
    e.next()
    return
  }

  if (!stored || !authRec) fail()
  const requesterRole = get(authRec, 'role')

  if (requesterRole === 'admin') {
    const ownPilgrimage = get(authRec, 'assigned_pilgrimage')
    const isSelf = String(stored.id) === String(authRec.id)
    // Administrator bez przypisania nie administruje żadnym kontem.
    if (!ownPilgrimage) fail()
    // Cudze konto administratora (w tym superadministratora) jest poza zasięgiem.
    if (!isSelf && get(stored, 'role') === 'admin') fail()
    if (get(stored, 'is_superadmin') === 'true') fail()
    // Zmiana roli: administrator pielgrzymki może wyłącznie user -> opiekun
    // w swojej pielgrzymce, z grupą z tej pielgrzymki (ADR-0042a). Reszta
    // (w tym każda zmiana Z roli admin i NA rolę admin) jest zabroniona.
    if (get(rec, 'role') !== get(stored, 'role')) {
      let promotionOk = false
      if (!isSelf && get(stored, 'role') === 'user' && get(rec, 'role') === 'opiekun') {
        const targetPg = get(stored, 'assigned_pilgrimage')
        const newPg = get(rec, 'assigned_pilgrimage')
        const newGroup = get(rec, 'guardian_group')
        let newGroupPg = ''
        if (newGroup) {
          try {
            newGroupPg = String($app.findRecordById('groups', newGroup).get('pilgrimage') || '')
          } catch (err) {
            newGroupPg = ''
          }
        }
        if (
          (targetPg === '' || targetPg === ownPilgrimage) &&
          newPg === ownPilgrimage &&
          newGroup &&
          newGroupPg === ownPilgrimage
        ) {
          promotionOk = true
        }
      }
      if (!promotionOk) fail()
    }
    if (get(rec, 'is_superadmin') !== get(stored, 'is_superadmin')) fail()
    // Flaga demo należy wyłącznie do hooka demo-login (ADR-0029).
    if (get(rec, 'demo_all_pilgrimages') !== get(stored, 'demo_all_pilgrimages')) fail()
    // E-mail jest tożsamością logowania OTP - zmienia go tylko superuser.
    // Sprawdzamy też samo żądanie: PocketBase potrafi ustawić `verified`
    // przed hookiem aktualizacji, więc porównanie ze stanem bazy nie wystarcza.
    if (sent('email') || sent('verified')) fail()
    if (get(rec, 'email') !== get(stored, 'email')) fail()
    if (get(rec, 'verified') !== get(stored, 'verified')) fail()
    const oldPilgrimage = get(stored, 'assigned_pilgrimage')
    const newPilgrimage = get(rec, 'assigned_pilgrimage')
    if (newPilgrimage !== oldPilgrimage) {
      // Admin może wyłącznie przypisać konto bez pielgrzymki do swojej.
      if (!(oldPilgrimage === '' && newPilgrimage === ownPilgrimage)) fail()
      // #973: przypisanie daje adminowi kod logowania do konta. Osobę z aktywnym
      // zapisem w innej pielgrzymce przypisuje więc tylko superadministrator.
      const foreign = $app.findRecordsByFilter(
        'participants',
        "user = {:user} && pilgrimage != {:own} && status != 'cancelled'",
        '',
        1,
        0,
        { user: String(e.record.id), own: ownPilgrimage },
      )
      if (foreign.length > 0) {
        throw new ApiError(
          403,
          'Ta osoba jest zapisana na inną pielgrzymkę. Przypisać ją może tylko superadministrator.',
        )
      }
    }
    if (!isSelf && oldPilgrimage !== '' && oldPilgrimage !== ownPilgrimage) fail()
    // Zmiana grupy opiekuna: tylko na rekordzie roli opiekun (obecnej albo
    // nadawanej w tym samym żądaniu) i tylko na grupę z własnej pielgrzymki.
    // Zapobiega podpięciu opiekuna pod obcą grupę oraz dokładaniu grupy
    // kontom innych ról (ADR-0042a).
    const oldGroup = get(stored, 'guardian_group')
    const newGroup = get(rec, 'guardian_group')
    if (newGroup !== oldGroup) {
      // ADR-0044: przypisać grupę może tylko konto roli `opiekun` i tylko
      // grupę z pielgrzymki administratora; odpięcie (puste) jest dozwolone,
      // żeby zmiana opiekuna w formularzu grupy mogła wyczyścić poprzedniego.
      if (newGroup) {
        let effGroupPg = ''
        try {
          effGroupPg = String($app.findRecordById('groups', newGroup).get('pilgrimage') || '')
        } catch (err) {
          effGroupPg = ''
        }
        if (get(rec, 'role') !== 'opiekun' || effGroupPg !== ownPilgrimage) fail()
      }
      if (!isSelf && oldPilgrimage !== '' && oldPilgrimage !== ownPilgrimage) fail()
    }
    syncEmailVisibility()
    e.next()
    return
  }

  // Zwykły użytkownik i opiekun: własny profil, ale bez zmian uprawnień,
  // przypisania i grupy opiekuna (te ustawia admin/superadministrator).
  for (const name of [
    'role',
    'email',
    'verified',
    'assigned_pilgrimage',
    'guardian_group',
    'is_superadmin',
    'demo_all_pilgrimages',
  ]) {
    if (sent(name)) fail()
    if (get(rec, name) !== get(stored, name)) fail()
  }
  syncEmailVisibility()
  e.next()
}, 'users')

// Usuwanie kont: administrator pielgrzymki nie usuwa innych administratorów
// ani superadministratora - nawet jeśli są uczestnikami jego pielgrzymki.
onRecordDeleteRequest((e) => {
  const fail = () => {
    throw new ApiError(403, 'Nie możesz usunąć tego konta.')
  }
  const get = (record, name) => {
    try {
      const value = record.get(name)
      return value === null || value === undefined ? '' : String(value)
    } catch (err) {
      return ''
    }
  }
  // Ostatni superadministrator nie może zniknąć żadną ścieżką: DELETE przez
  // API, konto superusera PocketBase ani proces RODO (sprawdzany osobno).
  let targetSuper = false
  try {
    targetSuper = e.record.get('is_superadmin') === true
  } catch (err) {}
  if (targetSuper) {
    let superCount = 0
    try {
      superCount = $app.findRecordsByFilter('users', 'is_superadmin = true', '', 2, 0).length
    } catch (err) {
      superCount = 0
    }
    if (superCount <= 1) {
      throw new ApiError(403, 'Nie można usunąć ostatniego konta superadministratora.')
    }
  }
  let isSU = false
  try {
    if (typeof e.hasSuperuserAuth === 'function') isSU = !!e.hasSuperuserAuth()
  } catch (err) {}
  if (isSU) {
    e.next()
    return
  }
  let info = null
  try {
    info = e.requestInfo()
  } catch (err) {}
  const authRec = e.auth || (info && info.auth) || null
  if (!authRec) fail()
  // Superadministrator aplikacji może usuwać konta administracyjne.
  if (get(authRec, 'is_superadmin') === 'true') {
    e.next()
    return
  }
  const targetId = String(e.record.id || '')
  // Samodzielne usunięcie konta jest zabronione - przechodzi przez RODO.
  if (targetId && targetId === String(authRec.id)) fail()
  if (get(authRec, 'role') !== 'admin') fail()
  const ownPilgrimage = get(authRec, 'assigned_pilgrimage')
  if (!ownPilgrimage) fail()
  let stored = null
  try {
    stored = $app.findRecordById('users', targetId)
  } catch (err) {
    fail()
  }
  if (!stored) fail()
  if (get(stored, 'role') === 'admin' || get(stored, 'is_superadmin') === 'true') fail()
  if (get(stored, 'assigned_pilgrimage') !== ownPilgrimage) fail()
  e.next()
}, 'users')
