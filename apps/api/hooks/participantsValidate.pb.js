// B-10: walidacje biznesowe zapisu uczestnika (reguły 1–7) + pola serwerowe.
// Wszystko wewnątrz callbacków (JSVM nie widzi deklaracji z góry pliku).
const participantRulesHandler = () => (e) => {
  // Tylko kolekcja participants (hook bez kwalifikatora odpala się dla wszystkich).
  // e.collection.name bywa nieczytelne w goja — rozstrzyga e.record.collection().id.
  let cname = ''
  try {
    if (e.collection) cname = String(e.collection.name || '')
  } catch (collErr) {}
  if (cname !== 'participants') {
    try {
      const pcol = $app.findCollectionByNameOrId('participants')
      const rid = String(
        (e.record && typeof e.record.collection === 'function' && e.record.collection().id) || '',
      )
      cname = rid && pcol && rid === String(pcol.id) ? 'participants' : 'other'
    } catch (collErr2) {
      if (cname !== 'users' && cname !== '') {
        e.next()
        return
      }
      cname = 'other'
    }
  }
  if (cname !== 'participants') {
    e.next()
    return
  }
  const fail = (msg) => {
    throw new BadRequestError(msg)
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
    try {
      if (info && typeof info.hasSuperuserAuth === 'function') return !!info.hasSuperuserAuth()
    } catch (err) {}
    try {
      if (info && typeof info.hasSuperuserAuth === 'boolean') return !!info.hasSuperuserAuth
    } catch (err) {}
    return false
  })()
  const role = (() => {
    try {
      return authRec ? String(authRec.get('role') || '') : ''
    } catch (err) {
      return ''
    }
  })()
  const isAdmin = role === 'admin'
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
  if (!pilgrimageId) fail('Wybierz pielgrzymkę.')
  let pg = null
  try {
    pg = $app.findRecordById('pilgrimages', pilgrimageId)
  } catch (err) {
    pg = null
  }
  if (!pg) fail('Wybrana pielgrzymka nie istnieje.')

  // Create/update wykrywamy przez istnienie rekordu (bez parametru z zewnątrz:
  // domknięcia żyją tylko w ramach jednego wykonania).
  // MUSI być przed wszystkimi regułami (TDZ: let/const przed użyciem).
  let selfId = '000000000000000'
  let isUpdate = false
  let storedRec = null
  try {
    const cid = String(rec.id || '')
    if (cid) {
      const probe = $app.findRecordById('participants', cid)
      if (probe) {
        selfId = cid
        isUpdate = true
        storedRec = probe
      }
    }
  } catch (probeErr) {}
  // Reguła 1: user = zalogowany; admin wiąże tylko konto swojej pielgrzymki albo
  // konto bez pielgrzymki (#973). Ograniczenia admina nie ma superadmin.
  const ownerId = str(get('user'))
  const requesterId = (() => {
    try {
      return authRec ? String(authRec.id) : ''
    } catch (err) {
      return ''
    }
  })()
  if (!isAdmin) {
    if (!requesterId) {
      if (ownerId) fail('Zapis musi być powiązany z Twoim kontem.')
    } else if (ownerId && ownerId !== requesterId) {
      fail('Zapis musi być powiązany z Twoim kontem.')
    }
  } else if (ownerId && authRec.get('is_superadmin') !== true) {
    // Niezmienione konto przechodzi: osoba z innej pielgrzymki może sama zapisać
    // się tutaj, a admin musi móc prowadzić jej zapis (status, grupa).
    const linkedId = isUpdate ? str($app.findRecordById('participants', selfId).get('user')) : ''
    if (ownerId !== linkedId) {
      let owner = null
      try {
        owner = $app.findRecordById('users', ownerId)
      } catch (err) {
        owner = null
      }
      const ownerPilgrimage = owner ? str(owner.get('assigned_pilgrimage')) : ''
      if (!owner || (ownerPilgrimage && ownerPilgrimage !== str(authRec.get('assigned_pilgrimage')))) {
        fail('To konto należy do innej pielgrzymki.')
      }
    }
  }

  // Issue #187 / #920: limit anonimowych zapisów (create bez auth): domyślnie
  // 30/h na IP (ANON_REG_MAX_PER_IP) i 3/h na e-mail. Zalogowany użytkownik
  // (i admin) nie podlega temu limitowi.
  // Licznik żyje w $app.store() wspólnym dla runtime'ów JSVM (#656) — patrz
  // lib/anonymousRegistrationLimit.js.
  if (!isUpdate && !requesterId && !isAdmin) {
    let allowed = true
    try {
      const limiter = require(__hooks + '/lib/anonymousRegistrationLimit.js')
      const ip = (() => {
        try {
          return typeof e.realIP === 'function' ? String(e.realIP()) : String(e.realIP || '')
        } catch (err) {
          return ''
        }
      })()
      const pepper =
        String($os.getenv('OTP_IP_SALT') || '').trim() ||
        String($os.getenv('CONSENT_IP_PEPPER') || '').trim() ||
        'ordynariat-dev-pepper'
      const hash = (value) => $security.sha256(value + ':' + pepper)
      const email = str(get('email')).trim().toLowerCase()
      const maxPerIp = limiter.resolveMaxPerIp($os.getenv('ANON_REG_MAX_PER_IP'))
      allowed = limiter.allowAnonymousRegistration(
        hash(ip || 'unknown'),
        email ? hash(email) : '',
        Date.now(),
        $app.store(),
        maxPerIp,
      )
    } catch (limitErr) {
      // Awaria limitera nie może blokować zapisu (dostępność > ochrona).
      console.log('anonymous registration limit unavailable')
      allowed = true
    }
    if (!allowed) {
      throw new ApiError(429, 'Zbyt wiele prób zapisu. Odczekaj godzinę i spróbuj ponownie.')
    }
  }

  // Pola decyzyjne zapisu nadaje wyłącznie organizator. Bez tego klient mógł
  // wysłać status "confirmed" i ominąć listę rezerwową oraz akceptację.
  if (!isAdmin && !isUpdate) {
    try {
      rec.set('status', 'pending')
    } catch (err) {}
    try {
      rec.set('group', '')
    } catch (err) {}
    // Pola redakcyjne organizatora nie należą do formularza pielgrzyma.
    try {
      rec.set('notes', '')
    } catch (err) {}
    // Adres e-mail jest nieczuły na wielkość liter - normalizujemy go, żeby
    // kontrola duplikatów działała także dla zapisów bez konta.
    try {
      rec.set('email', str(get('email')).trim().toLowerCase())
    } catch (err) {}
  }

  if (!isAdmin) {
    // Reguła 2: zgoda na przetwarzanie.
    if (get('consent_processing') !== true) fail('Zgoda na przetwarzanie danych jest wymagana do zapisu.')
    // Formularz wojskowy: pola jednostki, stopnia i stanowiska oraz zgoda na
    // wizerunek są wymagane TYLKO przy tworzeniu zapisu (stare rekordy nie
    // mają nowych pól i edycja ich nie dotyczy).
    if (!isUpdate) {
      if (!str(get('military_unit')).trim()) fail('Podaj jednostkę wojskową.')
      if (!str(get('rank')).trim()) fail('Podaj stopień.')
      if (!str(get('position')).trim()) fail('Podaj stanowisko.')
      if (get('consent_image') !== true) fail('Zgoda na wykorzystanie wizerunku jest wymagana do zapisu.')
    }
    // Reguła 3: dane o zdrowiu → osobna zgoda (art. 9 RODO).
    const healthNotes = str(get('health_notes'))
    if (healthNotes && get('consent_health') !== true) {
      fail('Zapisaliśmy informacje o zdrowiu, więc potrzebna jest osobna zgoda (art. 9 RODO).')
    }
    // Wersja zgody musi być aktualna; dowody (data/IP) ustawiamy na końcu,
    // po sprawdzeniu pól niezmiennych dla właściciela (reguła 10).
    const currentVersion = String($os.getenv('CONSENT_VERSION') || '').trim() || '2026-12-14-v2'
    const sentVersion = str(get('consent_version')).trim()
    if (sentVersion && sentVersion !== currentVersion) {
      fail('Wersja zgody jest nieaktualna. Odśwież stronę i spróbuj ponownie.')
    }
    // Reguła 4: PESEL tylko gdy pielgrzymka go zbiera.
    let collectPesel = false
    try {
      collectPesel = pg.get('collect_pesel') === true
    } catch (err) {
      collectPesel = false
    }
    if (!collectPesel) {
      const pesel = str(get('pesel'))
      if (pesel) fail('Ta pielgrzymka nie zbiera numerów PESEL.')
      try {
        rec.set('pesel', '')
      } catch (err) {}
    }
    // Reguła 5: okno zapisów (status + enrollment_open + granice dat).
    let status = ''
    let open = false
    try {
      status = String(pg.get('status') || '')
      open = pg.get('enrollment_open') === true
    } catch (err) {}
    if (status !== 'published' || !open) fail('Zapisy na tę pielgrzymkę są zamknięte.')
    const nowMs = Date.now()
    const bound = (name) => {
      try {
        const v = pg.get(name)
        if (!v) return null
        const t = Date.parse(String(v))
        return isNaN(t) ? null : t
      } catch (err) {
        return null
      }
    }
    const from = bound('enrollment_opens_at')
    const to = bound('enrollment_closes_at')
    if (from !== null && nowMs < from) fail('Zapisy na tę pielgrzymkę jeszcze się nie rozpoczęły.')
    if (to !== null && nowMs > to) fail('Zapisy na tę pielgrzymkę już się zakończyły.')
    // Reguła 10 (krok 10 epiku): właściciel zmienia tylko dane kontaktowe.
    if (isUpdate && requesterId) {
      let stored = null
      try {
        stored = $app.findRecordById('participants', String(rec.id))
      } catch (err) {
        stored = null
      }
      if (stored) {
        const editable = [
          'phone',
          'email',
          'address',
          'emergency_contact_name',
          'emergency_contact_phone',
          'shirt_size',
          'health_notes',
        ]
        const sget = (n) => {
          try {
            return stored.get(n)
          } catch (err) {
            return null
          }
        }
        const names = [
          'user',
          'pilgrimage',
          'group',
          'first_name',
          'last_name',
          'birth_date',
          'pesel',
          'status',
          'notes',
          'consent_processing',
          'consent_health',
          'consent_image',
          'consent_version',
          'consent_at',
        ]
        for (const n of names) {
          if (
            String(get(n) === null || get(n) === undefined ? '' : get(n)) !==
            String(sget(n) === null || sget(n) === undefined ? '' : sget(n))
          ) {
            fail('Tego pola nie możesz zmienić w swoim zapisie.')
          }
        }
        void editable
        let storedStatus = ''
        try {
          storedStatus = String(stored.get('status') || '')
        } catch (err) {}
        if (storedStatus === 'cancelled') fail('Anulowanego zapisu nie można edytować.')
      }
    }
  }

  // Reguła 5b: grupa musi należeć do tej samej pielgrzymki (E3-07).
  const groupId = str(get('group'))
  if (groupId) {
    let group = null
    try {
      group = $app.findRecordById('groups', groupId)
    } catch (err) {
      group = null
    }
    if (!group) fail('Wybrana grupa nie istnieje.')
    let groupPilgrimage = ''
    try {
      groupPilgrimage = String(group.get('pilgrimage') || '')
    } catch (err) {}
    if (groupPilgrimage !== pilgrimageId) fail('Grupa należy do innej pielgrzymki.')
  }

  // Reguła 6: brak drugiego nieanulowanego zapisu (też dla admina — higiena danych).
  const checkUser = isAdmin ? ownerId : ownerId || requesterId
  if (checkUser) {
    let dups = []
    try {
      dups = $app.findRecordsByFilter(
        'participants',
        "user = {:user} && pilgrimage = {:pg} && status != 'cancelled' && id != {:id}",
        '',
        1,
        0,
        { user: checkUser, pg: pilgrimageId, id: selfId },
      )
    } catch (err) {
      dups = []
    }
    if (dups && dups.length > 0) fail('Masz już zapis na tę pielgrzymkę.')
  }
  // Zapis bez konta nie ma `user`, więc duplikat rozpoznajemy po e-mailu.
  if (!isAdmin && !checkUser) {
    const email = str(get('email')).trim().toLowerCase()
    if (email) {
      let emailDups = []
      try {
        emailDups = $app.findRecordsByFilter(
          'participants',
          "pilgrimage = {:pg} && email = {:email} && status != 'cancelled' && id != {:id}",
          '',
          1,
          0,
          { pg: pilgrimageId, email: email, id: selfId },
        )
      } catch (err) {
        emailDups = []
      }
      if (emailDups && emailDups.length > 0) {
        fail('Na ten adres e-mail istnieje już zapis na tę pielgrzymkę.')
      }
    }
  }

  // Reguła 7: lista rezerwowa przy pełnym limicie (sukces, nie błąd).
  let st = ''
  try {
    st = String(get('status') || '')
  } catch (err) {}
  if (!st) {
    try {
      rec.set('status', 'pending')
      st = 'pending'
    } catch (err) {}
  }
  // Reguła 7 tylko przy tworzeniu albo przejściu anulowanego zapisu w pending;
  // edycja innego zapisu nie może zmienić statusu.
  let prevStatus = ''
  if (isUpdate && storedRec) {
    try {
      prevStatus = String(storedRec.get('status') || '')
    } catch (err) {}
  }
  const applyCapacity = !isUpdate || (prevStatus === 'cancelled' && st === 'pending')
  if (applyCapacity && st === 'pending') {
    let cap = 0
    try {
      cap = Number(pg.get('capacity') || 0) || 0
    } catch (err) {}
    if (cap > 0) {
      let taken = -1
      try {
        const rows = $app.findRecordsByFilter(
          'participants',
          "pilgrimage = {:pg} && status != 'cancelled' && id != {:id}",
          '',
          cap + 1,
          0,
          { pg: pilgrimageId, id: selfId },
        )
        taken = rows ? rows.length : -1
      } catch (err) {
        taken = -1
      }
      if (taken >= 0 && taken >= cap) {
        try {
          rec.set('status', 'waitlist')
        } catch (err) {}
      }
    }
  }

  // Dowody zgody ustawia serwer (data z przeglądarki jest niezaufana).
  // Dopiero tutaj, po regule 10, żeby właściciel nie został odrzucony.
  if (!isAdmin) {
    const consentVersion = String($os.getenv('CONSENT_VERSION') || '').trim() || '2026-12-14-v2'
    try {
      rec.set('consent_at', new Date().toISOString())
    } catch (err) {}
    try {
      rec.set('consent_version', consentVersion)
    } catch (err) {}
  }

  e.next()
}

// Pierwszy hook żądania rezerwuje klucz i opakowuje resztę łańcucha (także e.next()).
onRecordCreateRequest((e) => {
  let info = null
  try {
    info = e.requestInfo()
  } catch (err) {}
  require(__hooks + '/lib/idempotency.js').guard(e, info, () => e.next())
}, 'participants')
onRecordCreateRequest(participantRulesHandler(), 'participants')
onRecordUpdateRequest(participantRulesHandler(), 'participants')
