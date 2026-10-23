// B-11: rejestr dostępu do danych osobowych (RODO art. 30).
// Logujemy wyłącznie dostęp organizatorów (rola admin) do participants:
// lista, podgląd cudzego rekordu, usunięcie. Własne rekordy userów — bez logu.
// Eksport: GET /api/ordynariat/log-export (admin) → action export_participants.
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
    if (who.role !== 'admin') return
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
    if (role !== 'admin') return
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
    if (cname === 'participants' && e.record) {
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
          pg = String(e.record.get('pilgrimage') || '')
        } catch (err) {}
        snapshot = { userId: id, pilgrimageId: pg }
      }
    }
  } catch (err) {
    snapshot = null
  }
  e.next()
  if (snapshot) {
    try {
      const r = new Record($app.findCollectionByNameOrId('access_logs'), {
        user: snapshot.userId,
        pilgrimage: snapshot.pilgrimageId,
        action: 'delete_data',
        record_count: 1,
      })
      $app.save(r)
    } catch (err) {
      console.log('access_log_write_failed')
    }
  }
})

// Eksport (E3-13, B-14): jawne logowanie po stronie backendu.
routerAdd('GET', '/api/ordynariat/log-export', (e) => {
  const normStr = (v) => (v === null || v === undefined ? '' : String(v))
  let who = { role: '', id: '' }
  try {
    const info = e.requestInfo()
    const a = e.auth || (info && info.auth)
    if (a) who = { role: normStr(a.get('role')), id: normStr(a.id) }
  } catch (err) {}
  if (who.role !== 'admin') return e.noContent(403)
  let pg = ''
  let n = 0
  try {
    const ri = e.requestInfo()
    pg = normStr(ri && ri.query ? ri.query.pilgrimage : '')
    n = parseInt(normStr(ri && ri.query ? ri.query.count : '0'), 10) || 0
  } catch (err) {}
  try {
    const r = new Record($app.findCollectionByNameOrId('access_logs'), {
      user: who.id,
      pilgrimage: pg,
      action: 'export_participants',
      record_count: n,
    })
    $app.save(r)
  } catch (err) {
    console.log('access_log_write_failed')
  }
  return e.json(200, { logged: true })
})
