// E3-14: twarde usuniecie uczestnika na wniosek RODO.
//
// Operacja nieodwracalna, dlatego:
// - tylko rola `admin` (albo superuser PocketBase),
// - administrator dziala wylacznie w swojej pielgrzymce (IDOR),
// - konta adminow i superadminow nie sa usuwane ta droga,
// - wymaga przepisania nazwiska uczestnika (potwierdzenie w dialogu),
// - usuwa rekord uczestnika, powiazane dane konta i konto uzytkownika,
// - zapisuje `delete_data` w rejestrze dostepu (bez danych osobowych w opisie).
// Reguly dostepu nie wystarcza: usuniecie konta wymaga uprawnien systemowych.
routerAdd('POST', '/api/ordynariat/delete-participant', (e) => {
  const normStr = (v) => (v === null || v === undefined ? '' : String(v))
  let who = { role: '', id: '', pilgrimage: '', superadmin: false }
  let isSU = false
  let body = {}
  try {
    const ri = e.requestInfo()
    const a = e.auth || (ri && ri.auth)
    if (a) {
      who = {
        role: normStr(a.get('role')),
        id: normStr(a.id),
        pilgrimage: normStr(a.get('assigned_pilgrimage')),
        superadmin: a.get('is_superadmin') === true,
      }
    }
    body = (ri && ri.body) || {}
    if (typeof e.hasSuperuserAuth === 'function') isSU = !!e.hasSuperuserAuth()
  } catch (err) {}
  if (!isSU && who.role !== 'admin') return e.noContent(403)

  const participantId = normStr(body.participantId)
  const confirmation = normStr(body.confirmationName).trim().toLowerCase()
  if (!participantId || !confirmation) {
    return e.json(400, { message: 'Brak identyfikatora lub potwierdzenia.' })
  }

  let participant = null
  try {
    participant = $app.findRecordById('participants', participantId)
  } catch (err) {
    return e.json(404, { message: 'Nie znaleziono uczestnika.' })
  }

  const lastName = normStr(participant.get('last_name')).trim().toLowerCase()
  if (lastName !== confirmation) {
    return e.json(422, { message: 'Nazwisko nie zgadza sie z rekordem.' })
  }

  const pilgrimageId = normStr(participant.get('pilgrimage'))
  const userId = normStr(participant.get('user'))

  // Administrator pielgrzymki A nie dotyka danych pielgrzymki B.
  if (!isSU && !who.superadmin) {
    if (!who.pilgrimage || who.pilgrimage !== pilgrimageId) {
      return e.json(403, { message: 'Uczestnik nalezy do innej pielgrzymki.' })
    }
  }

  // Konto administracyjne nie jest usuwane przez ten endpoint - nawet gdy
  // administrator jest uczestnikiem pielgrzymki.
  let targetUser = null
  if (userId) {
    try {
      targetUser = $app.findRecordById('users', userId)
    } catch (err) {
      targetUser = null
    }
    if (targetUser) {
      const targetRole = normStr(targetUser.get('role'))
      if (targetRole === 'admin' || targetUser.get('is_superadmin') === true) {
        return e.json(403, { message: 'Konta administracyjnego nie mozna usunac ta droga.' })
      }
    }
  }

  // #973: konto osoby z innej pielgrzymki zostaje, usuwamy tylko jej zapis.
  const accountPilgrimage = targetUser ? normStr(targetUser.get('assigned_pilgrimage')) : ''
  const foreignAccount =
    !isSU && !who.superadmin && accountPilgrimage !== '' && accountPilgrimage !== who.pilgrimage

  const chatCascade = require(__hooks + '/lib/participantChatCascade.js')
  let accountDeleted = false
  try {
    // #525: wszystko w jednej transakcji - przy bledzie zadnej czesciowej zmiany.
    $app.runInTransaction((txApp) => {
      txApp.delete(participant)
      if (userId && targetUser && !foreignAccount) {
        // Konto bez innych zapisow: usuwamy je razem z danymi uzytkownika.
        let otherRegistrations = 0
        try {
          const rows = txApp.findRecordsByFilter('participants', 'user = {:user}', '', 1, 0, {
            user: userId,
          })
          otherRegistrations = rows ? rows.length : 0
        } catch (err) {}
        if (otherRegistrations === 0) {
          chatCascade.cascadeUserChatData(txApp, userId, who.id)
          const related = ['favorites', 'push_subscriptions', 'user_points']
          for (let i = 0; i < related.length; i++) {
            const records = txApp.findRecordsByFilter(related[i], 'user = {:user}', '', 0, 0, {
              user: userId,
            })
            if (records && records.length) {
              for (let j = 0; j < records.length; j++) txApp.delete(records[j])
            }
          }
          txApp.delete(targetUser)
          accountDeleted = true
        }
      }
    })
  } catch (err) {
    return e.json(500, { message: 'Nie udalo sie usunac uczestnika.' })
  }

  try {
    const log = new Record($app.findCollectionByNameOrId('access_logs'), {
      user: who.id,
      pilgrimage: pilgrimageId,
      action: 'delete_data',
      record_count: 1,
      details: accountDeleted ? 'konto usuniete' : 'uczestnik usuniety',
    })
    $app.save(log)
  } catch (err) {
    console.log('access_log_write_failed')
  }

  return e.json(200, { deleted: true })
})
