// ADR-0097: personel panelu generuje kod logowania OTP dla osoby.
//
// POST /api/ordynariat/staff/login-code  { userId }
// Odpowiedź: { otpId, code, expiresAt }
//
// Ścieżka tworzy OTP wbudowanym mechanizmem PocketBase (rekord `_otps`,
// hashowany polem `password`), bez wysyłki e-maila i bez limitów publicznego
// `request-otp`. Kod weryfikuje standardowy `auth-with-otp`.
// Uprawnienia: admin - konto user/opiekun własnej pielgrzymki; opiekun -
// konto user własnej pielgrzymki, zapisane do własnej grupy. Konta admin/superadmin
// obsługuje tylko superadmin lub superuser PocketBase. Pielgrzym - 403.
// Audyt powstaje przed OTP; kod NIGDY nie trafia do logów ani wpisu audytu.
console.log('HOOKLOAD staffLoginCode.pb.js')

routerAdd('POST', '/api/ordynariat/staff/login-code', (e) => {
  // JSVM: wszystko definiujemy wewnątrz handlera.
  const str = (value) => (value === null || value === undefined ? '' : String(value))
  let info = null
  try {
    info = e.requestInfo()
  } catch (err) {}
  const auth = e.auth || (info && info.auth) || null
  if (!auth) return e.json(401, { message: 'Wymagane zalogowanie.' })

  const actorId = str(auth.id)
  const role = str(auth.get('role'))
  let isSuperuser = false
  let isSU = false
  try {
    if (typeof e.hasSuperuserAuth === 'function' && e.hasSuperuserAuth()) {
      isSuperuser = true
      isSU = true
    }
  } catch (err) {}
  try {
    if (auth.get('is_superadmin') === true || str(auth.get('is_superadmin')) === 'true') isSU = true
  } catch (err) {}
  if (!isSU && role !== 'admin' && role !== 'opiekun') {
    return e.json(403, { message: 'Brak uprawnień do generowania kodu logowania.' })
  }

  const body = (info && info.body) || {}
  const userId = str(body.userId).trim()
  if (!userId) return e.json(400, { message: 'Wybierz osobę.' })

  let target = null
  try {
    target = $app.findRecordById('users', userId)
  } catch (err) {
    target = null
  }
  if (!target) return e.json(404, { message: 'Nie znaleziono konta osoby.' })

  const targetPilgrimage = (() => {
    try {
      return str(target.get('assigned_pilgrimage'))
    } catch (err) {
      return ''
    }
  })()
  const targetRole = str(target.get('role'))
  const targetIsSuperadmin =
    target.get('is_superadmin') === true || str(target.get('is_superadmin')) === 'true'

  if (!isSU && (targetRole === 'admin' || targetIsSuperadmin)) {
    return e.json(403, { message: 'Kod dla konta administracyjnego może wygenerować tylko superadmin.' })
  }

  // Administrator bez uprawnień superadmina działa tylko we własnej pielgrzymce.
  if (!isSU && role === 'admin') {
    const assigned = str(auth.get('assigned_pilgrimage'))
    const ordinaryRole = targetRole === 'user' || targetRole === 'opiekun'
    if (!assigned || targetPilgrimage !== assigned || !ordinaryRole) {
      return e.json(403, { message: 'Ta osoba jest poza zakresem Twojej pielgrzymki.' })
    }
  }

  // Opiekun: wyłącznie zwykłe konto uczestnika jego grupy w jego pielgrzymce -
  // ta sama klauzula zakresu co reguły `participants` (ADR-0042).
  if (!isSU && role === 'opiekun') {
    if (targetRole !== 'user') {
      return e.json(403, { message: 'Opiekun może wygenerować kod tylko dla pielgrzyma.' })
    }
    const assigned = str(auth.get('assigned_pilgrimage'))
    const group = str(auth.get('guardian_group'))
    if (!assigned || !group) {
      return e.json(403, { message: 'Brak przypisanej grupy.' })
    }
    // Sam zapis w grupie nie wystarcza: kod otwiera całe konto, więc konto musi
    // należeć do tej samej pielgrzymki (#973).
    if (targetPilgrimage !== assigned) {
      return e.json(403, { message: 'Ta osoba jest poza zakresem Twojej pielgrzymki.' })
    }
    let inScope = []
    try {
      inScope = $app.findRecordsByFilter(
        'participants',
        'user = {:user} && group = {:group} && pilgrimage = {:pilgrimage}',
        '',
        1,
        0,
        { user: userId, group: group, pilgrimage: assigned },
      )
    } catch (err) {
      inScope = []
    }
    if (!inScope || inScope.length === 0) {
      return e.json(403, { message: 'Ta osoba nie należy do Twojej grupy.' })
    }
  }

  // Bez zapisanego audytu nie wolno utworzyć ani zwrócić kodu.
  try {
    const log = new Record($app.findCollectionByNameOrId('access_logs'), {
      user: isSuperuser ? '' : actorId,
      pilgrimage: targetPilgrimage,
      action: 'staff_login_code',
      record_count: 1,
      details: 'konto docelowe: ' + userId + (isSuperuser ? '; aktor _superusers: ' + actorId : ''),
    })
    $app.save(log)
  } catch (err) {
    console.log('access_log_write_failed')
    return e.json(500, { message: 'Nie udało się zapisać audytu. Kod nie został wygenerowany.' })
  }

  const usersCol = $app.findCollectionByNameOrId('users')
  const length = parseInt(str(usersCol.otp.length), 10) || 6
  const durationSeconds = parseInt(str(usersCol.otp.duration), 10) || 900
  const code = $security.randomStringWithAlphabet(length, '1234567890')

  let otpId = ''
  try {
    const otp = new Record($app.findCollectionByNameOrId('_otps'))
    otp.set('collectionRef', usersCol.id)
    otp.set('recordRef', userId)
    otp.setPassword(code)
    $app.save(otp)
    otpId = str(otp.id)
  } catch (err) {
    console.log('staff_login_code_create_failed')
    return e.json(500, { message: 'Nie udało się wygenerować kodu.' })
  }

  return e.json(200, {
    otpId: otpId,
    code: code,
    expiresAt: new Date(Date.now() + durationSeconds * 1000).toISOString(),
  })
})
