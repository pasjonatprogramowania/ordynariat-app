// R-02: zgody po stronie serwera.
// - create uczestnika wymaga consent_processing = true;
// - health_notes wymaga consent_health = true (art. 9 RODO);
// - consent_version musi być zgodna z aktualną treścią klauzuli;
// - consent_at, consent_version i consent_ip_hash ustawia serwer (UTC, skrót IP);
// - wycofanie zgody działa z poziomu konta (POST /api/ordynariat/consent/withdraw).
//
// UWAGA JSVM: helpery definiujemy wewnątrz callbacków; deklaracje z góry pliku
// nie są widoczne w handlerach.
console.log('HOOKLOAD consent.pb.js')

const consentHandler = () => (e) => {
  const currentVersion = () => {
    const raw = String($os.getenv('CONSENT_VERSION') || '').trim()
    return raw || '2026-10-11-v1'
  }
  const norm = (value) => (value === null || value === undefined ? '' : String(value))
  const ipHash = () => {
    let ip = ''
    try {
      ip = typeof e.realIP === 'function' ? String(e.realIP()) : String(e.realIP || '')
    } catch (err) {
      ip = ''
    }
    const pepper =
      String($os.getenv('CONSENT_IP_PEPPER') || '').trim() ||
      String($os.getenv('OTP_IP_SALT') || '').trim() ||
      'ordynariat-dev-pepper'
    return $security.sha256(ip + ':' + pepper)
  }

  let cname = ''
  try {
    if (e.collection) cname = String(e.collection.name || '')
  } catch (err) {}
  if (cname !== 'participants') {
    try {
      const pcol = $app.findCollectionByNameOrId('participants')
      const rid = String(
        (e.record && typeof e.record.collection === 'function' && e.record.collection().id) || '',
      )
      cname = rid && String(pcol.id) === rid ? 'participants' : 'other'
    } catch (err2) {
      cname = cname === '' ? 'other' : cname
    }
  }
  if (cname !== 'participants') {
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
    if (e.auth) role = String(e.auth.get('role') || '')
  } catch (err) {}
  const isAdmin = role === 'admin'
  const rec = e.record
  const get = (name) => {
    try {
      return rec.get(name)
    } catch (err) {
      return null
    }
  }

  if (!isAdmin) {
    if (get('consent_processing') !== true) {
      throw new BadRequestError('consent_required')
    }
    if (norm(get('health_notes')).trim() !== '' && get('consent_health') !== true) {
      throw new BadRequestError('health_consent_required')
    }
    const sentVersion = norm(get('consent_version')).trim()
    if (sentVersion && sentVersion !== currentVersion()) {
      throw new BadRequestError('consent_version_mismatch')
    }
  }

  // Pola dowodowe zawsze z serwera - data z przeglądarki jest niezaufana (ADR-0003).
  // Organizator (admin) może wprowadzić zgodę papierową z datą podpisania - jego
  // wartości NIE są nadpisywane (E3-14).
  if (!isAdmin) {
    try {
      rec.set('consent_at', new Date().toISOString())
    } catch (err) {}
    try {
      rec.set('consent_version', currentVersion())
    } catch (err) {}
    try {
      rec.set('consent_ip_hash', ipHash())
    } catch (err) {}
  }

  e.next()
}

onRecordCreateRequest(consentHandler())
onRecordUpdateRequest(consentHandler())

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
