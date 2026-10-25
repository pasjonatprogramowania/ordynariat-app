// E3-14: twarde usuniecie uczestnika na wniosek RODO.
//
// Operacja nieodwracalna, dlatego:
// - tylko rola `admin`,
// - wymaga przepisania nazwiska uczestnika (potwierdzenie w dialogu),
// - usuwa rekord uczestnika, powiazane dane konta i konto uzytkownika,
// - zapisuje `delete_data` w rejestrze dostepu (bez danych osobowych w opisie).
// Reguly dostepu nie wystarcza: usuniecie konta wymaga uprawnien systemowych.
routerAdd('POST', '/api/ordynariat/delete-participant', (e) => {
  const normStr = (v) => (v === null || v === undefined ? '' : String(v))
  let who = { role: '', id: '' }
  let body = {}
  try {
    const ri = e.requestInfo()
    const a = e.auth || (ri && ri.auth)
    if (a) who = { role: normStr(a.get('role')), id: normStr(a.id) }
    body = (ri && ri.body) || {}
  } catch (err) {}
  if (who.role !== 'admin') return e.noContent(403)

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
  let deletedUserName = ''

  try {
    $app.delete(participant)
  } catch (err) {
    return e.json(500, { message: 'Nie udalo sie usunac uczestnika.' })
  }

  if (userId) {
    try {
      const user = $app.findRecordById('users', userId)
      deletedUserName = normStr(user.get('email'))
      // Konto bez innych zapisow: usuwamy je razem z danymi uzytkownika.
      let otherRegistrations = 0
      try {
        const rows = $app.findRecordsByFilter('participants', 'user = "' + userId + '"', '', 1, 0)
        otherRegistrations = rows ? rows.length : 0
      } catch (err) {}
      if (otherRegistrations === 0) {
        const related = ['favorites', 'push_subscriptions', 'user_points']
        for (let i = 0; i < related.length; i++) {
          try {
            const records = $app.findRecordsByFilter(related[i], 'user = "' + userId + '"', '', 1000, 0)
            if (records && records.length) {
              for (let j = 0; j < records.length; j++) $app.delete(records[j])
            }
          } catch (err) {}
        }
        $app.delete(user)
      }
    } catch (err) {}
  }

  try {
    const log = new Record($app.findCollectionByNameOrId('access_logs'), {
      user: who.id,
      pilgrimage: pilgrimageId,
      action: 'delete_data',
      record_count: 1,
      details: deletedUserName ? 'konto usuniete' : 'uczestnik usuniety',
    })
    $app.save(log)
  } catch (err) {
    console.log('access_log_write_failed')
  }

  return e.json(200, { deleted: true })
})
