// C-03 (ADR-0012): kolejka powiadomien o zmianie planu.
// Hook TYLKO dopisuje wiersz do `push_outbox` - cala wysylka dzieje sie
// w usludze `apps/push-worker`. Zapis nigdy nie blokuje operacji
// (try/catch wszedzie; wyjatek nie przerywa zapisu wydarzenia).
// UWAGA JSVM: deklaracje z gory pliku NIE SA widoczne w callbackach -
// kazdy helper jest zdefiniowany LOKALNIE w swoim handlerze (duplikacja celowa).
console.log('HOOKLOAD pushNotifications.pb.js')

onRecordAfterCreateSuccess((e) => {
  // Najpierw reszta łańcucha PocketBase (m.in. rozgłoszenie realtime) — bez tego SSE milczy (#364).
  e.next()
  const sanitize = (text) => {
    try {
      return String(text || '')
        .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[kontakt]')
        .replace(/\d{9,}/g, '[tel]')
    } catch (err) {
      return ''
    }
  }
  const enqueue = (record) => {
    try {
      let pilgrimageId = ''
      let slug = ''
      let title = ''
      try {
        pilgrimageId = String(record.get('pilgrimage') || '')
        slug = String(record.get('slug') || '')
        title = String(record.get('title') || '')
      } catch (err) {}
      if (!pilgrimageId) return
      let status = ''
      try {
        const pg = $app.findRecordById('pilgrimages', pilgrimageId)
        status = String(pg.get('status') || '')
      } catch (err) {
        return
      }
      if (status !== 'published') return
      // Wydarzenie w nieopublikowanym dniu nie może ujawnić planu.
      let dayId = ''
      try {
        dayId = String(record.get('day') || '')
      } catch (err) {}
      if (!dayId) return
      try {
        const day = $app.findRecordById('plan_days', dayId)
        if (day.get('is_published') !== true) return
        if (String(day.get('pilgrimage') || '') !== pilgrimageId) return
      } catch (err) {
        return
      }
      const body = sanitize('Nowe wydarzenie: ' + title).slice(0, 500)
      const row = new Record($app.findCollectionByNameOrId('push_outbox'), {
        pilgrimage: pilgrimageId,
        event: String(record.id || ''),
        title: 'Zmiana planu',
        body: body || 'Zmiana planu',
        url: ('/plan/' + slug).slice(0, 300),
        attempts: 0,
      })
      $app.save(row)
    } catch (err) {
      try {
        $app.logger().error('push_outbox_enqueue_failed')
      } catch (logErr) {}
    }
  }
  try {
    enqueue(e.record)
  } catch (err) {
    try {
      $app.logger().error('push_outbox_enqueue_failed')
    } catch (logErr) {}
  }
}, 'events')

onRecordAfterUpdateSuccess((e) => {
  // Najpierw reszta łańcucha PocketBase (m.in. rozgłoszenie realtime) — bez tego SSE milczy (#364).
  e.next()
  const sanitize = (text) => {
    try {
      return String(text || '')
        .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[kontakt]')
        .replace(/\d{9,}/g, '[tel]')
    } catch (err) {
      return ''
    }
  }
  const enqueue = (record, original) => {
    try {
      const WATCHED = ['starts_at', 'ends_at', 'place_name', 'address', 'title']
      let changed = false
      try {
        for (const name of WATCHED) {
          let before = ''
          let after = ''
          try {
            before = original ? String(original.get(name) || '') : ''
          } catch (err) {}
          try {
            after = String(record.get(name) || '')
          } catch (err) {}
          if (before !== after) {
            changed = true
            break
          }
        }
      } catch (err) {}
      if (!changed) return
      let pilgrimageId = ''
      let slug = ''
      let title = ''
      let startsAt = ''
      try {
        pilgrimageId = String(record.get('pilgrimage') || '')
        slug = String(record.get('slug') || '')
        title = String(record.get('title') || '')
        startsAt = String(record.get('starts_at') || '')
      } catch (err) {}
      if (!pilgrimageId) return
      let status = ''
      try {
        const pg = $app.findRecordById('pilgrimages', pilgrimageId)
        status = String(pg.get('status') || '')
      } catch (err) {
        return
      }
      if (status !== 'published') return
      // Zmiana w nieopublikowanym dniu nie może wywołać powiadomienia.
      let dayId = ''
      try {
        dayId = String(record.get('day') || '')
      } catch (err) {}
      if (!dayId) return
      try {
        const day = $app.findRecordById('plan_days', dayId)
        if (day.get('is_published') !== true) return
        if (String(day.get('pilgrimage') || '') !== pilgrimageId) return
      } catch (err) {
        return
      }
      const when = startsAt ? startsAt : 'bez terminu'
      const body = sanitize(when + ' — ' + title).slice(0, 500)
      const row = new Record($app.findCollectionByNameOrId('push_outbox'), {
        pilgrimage: pilgrimageId,
        event: String(record.id || ''),
        title: 'Zmiana planu',
        body: body || 'Zmiana planu',
        url: ('/plan/' + slug).slice(0, 300),
        attempts: 0,
      })
      $app.save(row)
    } catch (err) {
      try {
        $app.logger().error('push_outbox_enqueue_failed')
      } catch (logErr) {}
    }
  }
  try {
    let original = null
    try {
      original = e.record.original()
    } catch (err) {}
    enqueue(e.record, original)
  } catch (err) {
    try {
      $app.logger().error('push_outbox_enqueue_failed')
    } catch (logErr) {}
  }
}, 'events')
