// ADR-0097: personel panelu generuje kod logowania OTP dla osoby.
//
// POST /api/ordynariat/staff/login-code  { userId }
// Odpowiedź: { otpId, code, expiresAt }
//
// Ścieżka tworzy OTP wbudowanym mechanizmem PocketBase (rekord `_otps`,
// hashowany polem `password`), bez wysyłki e-maila i bez limitów publicznego
// `request-otp`. Kod weryfikuje standardowy `auth-with-otp`.
// Uprawnienia: admin - dowolne konto; opiekun - konto uczestnika własnej
// grupy i pielgrzymki; pielgrzym - 403; brak sesji - 401.
// Kod NIGDY nie trafia do logów ani wpisu audytu.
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
  let isSU = false
  try {
    if (typeof e.hasSuperuserAuth === 'function' && e.hasSuperuserAuth()) isSU = true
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

  // Opiekun: wyłącznie konto uczestnika jego grupy w jego pielgrzymce -
  // ta sama klauzula zakresu co reguły `participants` (ADR-0042).
  if (!isSU && role !== 'admin' && role === 'opiekun') {
    const assigned = str(auth.get('assigned_pilgrimage'))
    const group = str(auth.get('guardian_group'))
    if (!assigned || !group) {
      return e.json(403, { message: 'Brak przypisanej grupy.' })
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

  // Audyt: aktor, konto docelowe (id), czas rekordu automatyczny. Bez kodu.
  try {
    const log = new Record($app.findCollectionByNameOrId('access_logs'), {
      user: actorId,
      pilgrimage: targetPilgrimage,
      action: 'staff_login_code',
      record_count: 1,
      details: 'konto docelowe: ' + userId,
    })
    $app.save(log)
  } catch (err) {
    console.log('access_log_write_failed')
  }

  return e.json(200, {
    otpId: otpId,
    code: code,
    expiresAt: new Date(Date.now() + durationSeconds * 1000).toISOString(),
  })
})
