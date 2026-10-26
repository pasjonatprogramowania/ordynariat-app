// R-02: zgody po stronie serwera.
// Walidacja i dowody zgody uczestnika są w participantsValidate.pb.js
// (jeden handler dla participants — kolejność hooków nie może decydować
// o tym, czy reguła zdąży zablokować zapis).
// Ten plik obsługuje wycofanie zgody: POST /api/ordynariat/consent/withdraw.
console.log('HOOKLOAD consent.pb.js')

// Wycofanie zgody bez kontaktu z organizatorem (rodo.md § 4 pkt 5).
routerAdd('POST', '/api/ordynariat/consent/withdraw', (e) => {
  const currentVersion = () => String($os.getenv('CONSENT_VERSION') || '').trim() || '2026-10-11-v1'
  const norm = (value) => (value === null || value === undefined ? '' : String(value))
  let info = null
  try {
    info = e.requestInfo()
  } catch (err) {
    info = null
  }
  const who = e.auth || (info && info.auth) || null
  if (!who || !who.id) return e.noContent(401)

  let kind = ''
  let participantId = ''
  try {
    const body = (info && info.body) || {}
    kind = norm(body.kind).trim()
    participantId = norm(body.participantId).trim()
  } catch (err) {
    return e.json(400, { code: 'invalid_body' })
  }
  if (kind !== 'processing' && kind !== 'health' && kind !== 'image' && kind !== 'marketing') {
    return e.json(400, { code: 'invalid_consent_kind' })
  }

  try {
    if (kind === 'marketing') {
      const user = $app.findRecordById('users', String(who.id))
      user.set('consent_marketing', false)
      $app.save(user)
      return e.json(200, { withdrawn: true, suggestAccountDeletion: false })
    }

    let participant = null
    if (participantId) {
      try {
        const found = $app.findRecordById('participants', participantId)
        if (String(found.get('user') || '') === String(who.id)) participant = found
      } catch (err) {
        participant = null
      }
    } else {
      const rows = $app.findRecordsByFilter('participants', 'user = {:user}', '-created', 1, 0, {
        user: String(who.id),
      })
      if (rows && rows.length > 0) participant = rows[0]
    }
    if (!participant) return e.json(404, { code: 'participant_not_found' })

    const field =
      kind === 'processing' ? 'consent_processing' : kind === 'health' ? 'consent_health' : 'consent_image'
    participant.set(field, false)
    participant.set('consent_at', new Date().toISOString())
    participant.set('consent_version', currentVersion())
    $app.save(participant)
    return e.json(200, {
      withdrawn: true,
      suggestAccountDeletion: kind === 'processing',
    })
  } catch (err) {
    return e.json(500, { code: 'consent_withdraw_failed' })
  }
})
