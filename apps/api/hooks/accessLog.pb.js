// B-11: rejestr dostępu do danych osobowych (RODO art. 30).
// Logujemy wyłącznie dostęp organizatorów (rola admin) do participants:
// lista, podgląd cudzego rekordu, usunięcie. Własne rekordy userów — bez logu.
// Eksport: POST /api/ordynariat/log-export (admin) → action export_participants.
// Wpis nigdy nie blokuje operacji (try/catch wszędzie, e.next() zawsze).
// UWAGA JSVM: deklaracje z góry pliku NIE SĄ widoczne w callbackach —
// każdy helper jest zdefiniowany LOKALNIE w swoim handlerze (duplikacja celowa).
console.log('HOOKLOAD accessLog.pb.js')

onRecordsListRequest((e) => {
  const writeLog = (userId, pilgrimageId, action, recordCount) => {
    try {
      const r = new Record($app.findCollectionByNameOrId('access_logs'), {
        user: userId || '',
        pilgrimage: pilgrimageId || '',
        action: action,
        record_count: recordCount || 0,
      })
      $app.save(r)
    } catch (err) {
      console.log('access_log_write_failed')
    }
  }
  const requester = () => {
    let info = null
    try {
      info = e.requestInfo()
    } catch (err) {}
    const a = e.auth || (info && info.auth)
    if (!a) return { role: '', id: '' }
    try {
      return { role: String(a.get('role') || ''), id: String(a.id || '') }
    } catch (err) {
      return { role: '', id: '' }
    }
  }
  e.next()
  try {
    const cname = String((e.collection && (e.collection.name || e.collection)) || '')
    if (cname !== 'participants') return
    const who = requester()
    if (who.role !== 'admin' && who.role !== 'opiekun') return
    const recs = e.records || e.result || []
    const n = recs && typeof recs.length === 'number' ? recs.length : 0
    let pg = ''
    try {
      if (n > 0 && recs[0].get) pg = String(recs[0].get('pilgrimage') || '')
    } catch (err) {}
    writeLog(who.id, pg, 'list_participants', n)
  } catch (err) {
    console.log('access_log_write_failed')
  }
})

onRecordViewRequest((e) => {
  const writeLog = (userId, pilgrimageId, action, recordCount) => {
    try {
      const r = new Record($app.findCollectionByNameOrId('access_logs'), {
        user: userId || '',
        pilgrimage: pilgrimageId || '',
        action: action,
        record_count: recordCount || 0,
      })
      $app.save(r)
    } catch (err) {
      console.log('access_log_write_failed')
    }
  }
  e.next()
  try {
    const cname = String((e.collection && (e.collection.name || e.collection)) || '')
    if (cname !== 'participants') return
    let info = null
    try {
      info = e.requestInfo()
    } catch (err) {}
    const a = e.auth || (info && info.auth)
    if (!a) return
    let role = ''
    let id = ''
    try {
      role = String(a.get('role') || '')
      id = String(a.id || '')
    } catch (err) {}
    if (role !== 'admin' && role !== 'opiekun') return
    const rec = e.record
    if (!rec) return
    let owner = ''
    let pg = ''
    try {
      owner = String(rec.get('user') || '')
      pg = String(rec.get('pilgrimage') || '')
    } catch (err) {}
    if (owner && owner === id) return // własny rekord — bez logu
    writeLog(id, pg, 'view_participant', 1)
  } catch (err) {
    console.log('access_log_write_failed')
  }
})

onRecordDeleteRequest((e) => {
  let snapshot = null
  try {
    const cname = String((e.collection && (e.collection.name || e.collection)) || '')
    if (e.record) {
      let info = null
      try {
        info = e.requestInfo()
      } catch (err) {}
      const a = e.auth || (info && info.auth)
      let role = ''
      let id = ''
      try {
        if (a) {
          role = String(a.get('role') || '')
          id = String(a.id || '')
        }
      } catch (err) {}
      if (role === 'admin') {
        let pg = ''
        try {
          pg = cname === 'pilgrimages' ? String(e.record.id || '') : String(e.record.get('pilgrimage') || '')
        } catch (err) {}
        const ACTIONS = {
          participants: 'delete_data',
          pilgrimages: 'remove_pilgrimage',
          groups: 'remove_group',
          songs: 'remove_song',
          prayers: 'remove_prayer',
          plan_days: 'remove_day',
          events: 'remove_event',
          map_points: 'remove_map_point',
          users: 'delete_user',
        }
        snapshot = { userId: id, pilgrimageId: pg, action: ACTIONS[cname] || '' }
      }
    }
  } catch (err) {
    snapshot = null
  }
  e.next()
  if (snapshot && snapshot.action) {
    try {
      const r = new Record($app.findCollectionByNameOrId('access_logs'), {
        user: snapshot.userId,
        pilgrimage: snapshot.pilgrimageId,
        action: snapshot.action,
        record_count: 1,
      })
      $app.save(r)
    } catch (err) {
      console.log('access_log_write_failed')
    }
  }
})

// E3-06..E3-11: log operacji zapisu wykonywanych przez organizatora.
// Wpisy powstaja po stronie API - panel nie jest zrodlem prawdy o wlasnym dostepie.
// UWAGA JSVM: helpery MUSZA byc zdefiniowane lokalnie w kazdym handlerze.
onRecordCreateRequest((e) => {
  e.next()
  try {
    const cname = String((e.collection && (e.collection.name || e.collection)) || '')
    const ACTIONS = {
      pilgrimages: 'create_pilgrimage',
      groups: 'create_group',
      songs: 'create_song',
      prayers: 'create_prayer',
      plan_days: 'create_day',
      events: 'create_event',
      map_points: 'create_map_point',
      participants: 'create_participant',
      users: 'create_user',
    }
    const action = ACTIONS[cname]
    if (!action) return
    const info = e.requestInfo()
    const a = e.auth || (info && info.auth)
    if (!a || String(a.get('role') || '') !== 'admin') return
    let pg = ''
    try {
      pg = cname === 'pilgrimages' ? String(e.record.id || '') : String(e.record.get('pilgrimage') || '')
    } catch (err) {}
    const r = new Record($app.findCollectionByNameOrId('access_logs'), {
      user: String(a.id || ''),
      pilgrimage: pg,
      action: action,
      record_count: 1,
    })
    $app.save(r)
  } catch (err) {
    console.log('access_log_write_failed')
  }
})

onRecordUpdateRequest((e) => {
  let snapshot = null
  try {
    const cname = String((e.collection && (e.collection.name || e.collection)) || '')
    const ACTIONS = {
      participants: 'update_participant',
      pilgrimages: 'update_pilgrimage',
      groups: 'update_group',
      songs: 'update_song',
      prayers: 'update_prayer',
      plan_days: 'update_day',
      events: 'update_event',
      map_points: 'update_map_point',
    }
    const action = ACTIONS[cname] || ''
    if (action || cname === 'users') {
      let info = null
      try {
        info = e.requestInfo()
      } catch (err) {}
      const a = e.auth || (info && info.auth)
      let role = ''
      let id = ''
      try {
        if (a) {
          role = String(a.get('role') || '')
          id = String(a.id || '')
        }
      } catch (err) {}
      if (role === 'admin') {
        if (cname === 'users') {
          const mask = (value) => {
            const at = value.indexOf('@')
            if (at <= 0) return '***'
            return value.slice(0, 1) + '***' + value.slice(at)
          }
          let newRole = ''
          let newEmail = ''
          let oldRole = ''
          let oldEmail = ''
          try {
            newRole = String(e.record.get('role') || '')
            newEmail = String(e.record.get('email') || '')
          } catch (err) {}
          try {
            if (e.record.original()) {
              oldRole = String(e.record.original().get('role') || '')
              oldEmail = String(e.record.original().get('email') || '')
            }
          } catch (err) {}
          if (newRole !== oldRole) {
            snapshot = {
              userId: id,
              pilgrimageId: '',
              action: newRole === 'admin' ? 'grant_role' : 'revoke_role',
              details: mask(newEmail),
            }
          } else if (newEmail !== oldEmail) {
            snapshot = {
              userId: id,
              pilgrimageId: '',
              action: 'change_email',
              details: mask(oldEmail) + ' -> ' + mask(newEmail),
            }
          }
        } else {
          let pg = ''
          try {
            pg =
              cname === 'pilgrimages' ? String(e.record.id || '') : String(e.record.get('pilgrimage') || '')
          } catch (err) {}
          snapshot = { userId: id, pilgrimageId: pg, action: action, details: '' }
        }
      }
    }
  } catch (err) {
    snapshot = null
  }
  // Zawsze przepuszczamy zapis - log nigdy nie blokuje operacji.
  e.next()
  if (snapshot) {
    try {
      const r = new Record($app.findCollectionByNameOrId('access_logs'), {
        user: snapshot.userId,
        pilgrimage: snapshot.pilgrimageId,
        action: snapshot.action,
        record_count: 1,
        details: snapshot.details,
      })
      $app.save(r)
    } catch (err) {
      console.log('access_log_write_failed')
    }
  }
})
// Eksport (E3-13, B-14): jawne logowanie po stronie backendu.
routerAdd('POST', '/api/ordynariat/log-export', (e) => {
  try {
    e.response.header().set('Cache-Control', 'no-store')
  } catch (err) {}
  const normStr = (v) => (v === null || v === undefined ? '' : String(v))
  let who = { role: '', id: '', pilgrimage: '', superadmin: false }
  let isSU = false
  try {
    const info = e.requestInfo()
    const a = e.auth || (info && info.auth)
    if (a) {
      who = {
        role: normStr(a.get('role')),
        id: normStr(a.id),
        pilgrimage: normStr(a.get('assigned_pilgrimage')),
        superadmin: Boolean(a.get('is_superadmin')),
      }
    }
    if (typeof e.hasSuperuserAuth === 'function') isSU = !!e.hasSuperuserAuth()
  } catch (err) {}
  if (!isSU && who.role !== 'admin') return e.noContent(403)
  let pg = ''
  let action = 'export_participants'
  let details = 'eksport listy uczestników'
  let recordCount = 0
  try {
    const ri = e.requestInfo()
    const body = (ri && ri.body) || {}
    const requestedPg = normStr(body.pilgrimage)
    // Administrator loguje wyłącznie czynności we własnej pielgrzymce.
    if (!isSU && !who.superadmin) {
      if (!who.pilgrimage) return e.noContent(403)
      if (requestedPg && requestedPg !== who.pilgrimage) return e.noContent(403)
      pg = who.pilgrimage
    } else {
      pg = requestedPg
    }
    // Szczegóły i licznik wyłącznie ze strony serwera - klient nie jest źródłem prawdy.
    const requested = normStr(body.action)
    if (requested === 'request_deletion') {
      action = requested
      details = 'wniosek o usunięcie'
      recordCount = 1
    } else if (requested === 'assign_group') {
      action = requested
      details = 'przydział do grupy'
      recordCount = 1
    } else if (requested === 'publish_plan') {
      action = requested
      details = 'publikacja planu'
      recordCount = 1
    } else if (requested === 'access_log.view') {
      action = requested
      details = 'podgląd rejestru dostępu'
      recordCount = 0
    } else if (pg) {
      try {
        const rows = $app.findRecordsByFilter('participants', 'pilgrimage = {:pg}', '', 0, 0, {
          pg: pg,
        })
        recordCount = rows.length
      } catch (err) {
        recordCount = 0
      }
    }
  } catch (err) {}
  try {
    const r = new Record($app.findCollectionByNameOrId('access_logs'), {
      user: who.id,
      pilgrimage: pg,
      action: action,
      record_count: recordCount,
      details: details,
    })
    $app.save(r)
  } catch (err) {
    console.log('access_log_write_failed')
  }
  return e.json(200, { logged: true })
})
