// C-01/C-02: publiczny feed iCal (RFC 5545) i plik .ics pojedynczego wydarzenia.
// Uwierzytelnieniem jest przechowywane pole pilgrimages.ical_token (min 32 znaki,
// unikalne, autogenerowane — migracja 1751000100_domain.js).
// UWAGA JSVM: deklaracje z góry pliku NIE SĄ widoczne w callbackach —
// require(__hooks + "/lib/ical.js") i wszystkie helpery są definiowane
// LOKALNIE w każdym handlerze. Każdy handler w try/catch, bez sekretów w logach.
// UWAGA Go 1.22 ServeMux (PB 0.40.5):
// - wildcard musi być całym segmentem: "{eventId}.ics" panikuje przy starcie,
//   więc trasa eventu to /ical/{token}/event/{eventId}, a ".ics" z adresu
//   kontraktowego odcina handler;
// - /ical/{token}/feed.ics i /ical/link/{id} są dla muxa niejednoznaczne
//   (obie pasują do /ical/link/feed.ics) i razem panikują — dlatego link
//   i feed idą przez JEDNĄ trasę /ical/{a}/{b} z dispatchowaniem w handlerze
//   (a == "link" → link, b == "feed.ics" → feed). Ścieżki kontraktowe bez zmian.
console.log('HOOKLOAD icalFeed.pb.js')

routerAdd('GET', '/api/ordynariat/ical/{a}/{b}', (e) => {
  var denyEmpty = function () {
    try {
      e.response.header().set('Cache-Control', 'no-store')
    } catch (err) {}
    try {
      return e.string(404, '')
    } catch (err2) {
      return e.noContent(404)
    }
  }
  var seg = function (name) {
    try {
      return String(e.request.pathValue(name) || '')
    } catch (err) {
      return ''
    }
  }
  var getS = function (rec, name) {
    try {
      var v = rec.get(name)
      return v === null || v === undefined ? '' : String(v)
    } catch (err) {
      return ''
    }
  }
  var getN = function (rec, name) {
    try {
      var v = rec.get(name)
      if (typeof v === 'number') return v
      if (v === null || v === undefined || String(v).trim() === '') return null
      var n = parseFloat(v)
      return isNaN(n) ? null : n
    } catch (err) {
      return null
    }
  }
  var tipsOf = function (r) {
    var tips = []
    try {
      var raw = r.get('tips')
      if (raw && typeof raw !== 'string' && typeof raw.length === 'number') {
        for (var k = 0; k < raw.length; k++) {
          var t = raw[k]
          if (t === null || t === undefined) continue
          var ts = typeof t === 'string' ? t : t && t.text !== undefined ? String(t.text) : ''
          if (ts.trim() !== '') tips.push(ts)
        }
      } else if (typeof raw === 'string' && raw.trim() !== '') {
        tips.push(raw)
      }
    } catch (err) {}
    return tips
  }
  var toPlain = function (r) {
    var endsAt = getS(r, 'ends_at')
    return {
      id: String(r.id),
      title: getS(r, 'title'),
      type: getS(r, 'type'),
      startsAt: getS(r, 'starts_at'),
      endsAt: endsAt === '' ? null : endsAt,
      updated: getS(r, 'updated'),
      placeName: getS(r, 'place_name') === '' ? null : getS(r, 'place_name'),
      address: getS(r, 'address') === '' ? null : getS(r, 'address'),
      lat: getN(r, 'lat'),
      lng: getN(r, 'lng'),
      description: getS(r, 'description') === '' ? null : getS(r, 'description'),
      tips: tipsOf(r),
    }
  }
  var findPilgrimage = function (token) {
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) return null
    try {
      var rows = $app.findRecordsByFilter(
        'pilgrimages',
        'status = "published" && ical_token = "' + token + '"',
        '',
        1,
        0,
      )
      if (rows && rows.length > 0) return rows[0]
    } catch (err) {}
    return null
  }

  try {
    var a = seg('a')
    var b = seg('b')

    // --- link do subskrypcji: tylko właściciel pielgrzymki ---
    if (a === 'link') {
      var ax = null
      var isSU0 = false
      try {
        var ri0 = e.requestInfo()
        ax = e.auth || (ri0 && ri0.auth) || null
        if (typeof e.hasSuperuserAuth === 'function') isSU0 = !!e.hasSuperuserAuth()
      } catch (err) {
        ax = null
      }
      if (!ax && !isSU0) return e.json(401, { message: 'Brak uwierzytelnienia.', data: {} })
      var rec = null
      try {
        rec = $app.findRecordById('pilgrimages', b)
      } catch (err) {
        rec = null
      }
      if (!rec) return e.json(404, { error: 'ical.notPublished' })
      if (getS(rec, 'status') !== 'published' || getS(rec, 'ical_token') === '') {
        return e.json(404, { error: 'ical.notPublished' })
      }
      var allowed = isSU0
      try {
        if (!allowed && ax) {
          allowed =
            ax.get('is_superadmin') === true ||
            ax.get('demo_all_pilgrimages') === true ||
            String(ax.get('assigned_pilgrimage') || '') === String(rec.id)
        }
      } catch (err) {
        allowed = false
      }
      if (!allowed) return e.json(403, { message: 'Brak dostępu do tej pielgrzymki.', data: {} })
      // Adres budujemy wyłącznie z zaufanego appURL ustawień PocketBase.
      // Nagłówek Host nie może wstrzyknąć obcego adresu do linku.
      var base = ''
      try {
        var st = $app.settings()
        base = String((st && st.meta && st.meta.appURL) || '')
      } catch (err) {
        base = ''
      }
      base = base.replace(/\/+$/, '')
      if (!base) {
        try {
          base = String($os.getenv('APP_ADDRESS') || '')
            .trim()
            .replace(/\/+$/, '')
        } catch (err) {
          base = ''
        }
      }
      var appEnv = String($os.getenv('APP_ENV') || 'production')
        .trim()
        .toLowerCase()
      if (!base && appEnv === 'production') {
        return e.json(500, { error: 'ical.appUrlMissing' })
      }
      if (!base) base = 'http://localhost:8090'
      return e.json(200, {
        url: base + '/api/ordynariat/ical/' + getS(rec, 'ical_token') + '/feed.ics',
      })
    }

    // --- publiczny feed całej pielgrzymki ---
    if (b === 'feed.ics') {
      var ical = require(__hooks + '/lib/ical.js')
      var found = findPilgrimage(a)
      if (!found) return denyEmpty()
      var pid = String(found.id)
      var pname = getS(found, 'name')
      var pslug = getS(found, 'slug')
      var days = []
      try {
        days =
          $app.findRecordsByFilter(
            'plan_days',
            'pilgrimage = "' + pid + '" && is_published = true',
            'date',
            400,
            0,
          ) || []
      } catch (err) {
        days = []
      }
      var dayIds = {}
      for (var i = 0; i < days.length; i++) {
        try {
          dayIds[String(days[i].id)] = true
        } catch (err) {}
      }
      var events = []
      try {
        events = $app.findRecordsByFilter('events', 'pilgrimage = "' + pid + '"', 'starts_at', 2000, 0) || []
      } catch (err) {
        events = []
      }
      var list = []
      for (var j = 0; j < events.length; j++) {
        var dayId = ''
        try {
          dayId = String(events[j].get('day') || '')
        } catch (err) {}
        if (!dayIds[dayId]) continue
        list.push(toPlain(events[j]))
      }
      var now = ''
      try {
        now = new Date().toISOString()
      } catch (err) {
        now = ''
      }
      var ics = ical.buildCalendar({ name: pname, slug: pslug, events: list, now: now })
      try {
        e.response.header().set('Content-Type', 'text/calendar; charset=utf-8')
        e.response
          .header()
          .set('Content-Disposition', 'inline; filename="pielgrzymka-' + ical.safeSlug(pslug) + '.ics"')
        e.response.header().set('Cache-Control', 'public, max-age=900')
        e.response.header().set('X-Robots-Tag', 'noindex')
      } catch (err) {}
      return e.string(200, ics)
    }

    return denyEmpty()
  } catch (err) {
    return denyEmpty()
  }
})

// Plik .ics pojedynczego wydarzenia (C-02) — dokładnie jeden VEVENT.
// Pattern bez sufiksu (mux wymaga całego segmentu na wildcard);
// ".ics" z adresu kontraktowego odcina handler.
routerAdd('GET', '/api/ordynariat/ical/{token}/event/{eventId}', (e) => {
  var deny = function () {
    try {
      e.response.header().set('Cache-Control', 'no-store')
    } catch (err) {}
    try {
      return e.string(404, '')
    } catch (err2) {
      return e.noContent(404)
    }
  }
  try {
    var ical = require(__hooks + '/lib/ical.js')
    var token = ''
    var eventId = ''
    try {
      token = String(e.request.pathValue('token') || '')
    } catch (err) {
      token = ''
    }
    try {
      eventId = String(e.request.pathValue('eventId') || '').replace(/\.ics$/, '')
    } catch (err) {
      eventId = ''
    }
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) return deny()
    if (!eventId) return deny()
    var found = null
    try {
      var rows = $app.findRecordsByFilter(
        'pilgrimages',
        'status = "published" && ical_token = "' + token + '"',
        '',
        1,
        0,
      )
      if (rows && rows.length > 0) found = rows[0]
    } catch (err) {
      found = null
    }
    if (!found) return deny()
    var pid = String(found.id)
    var ev = null
    try {
      ev = $app.findRecordById('events', eventId)
    } catch (err) {
      ev = null
    }
    if (!ev) return deny()
    var evPil = ''
    try {
      evPil = String(ev.get('pilgrimage') || '')
    } catch (err) {}
    if (evPil !== pid) return deny()
    var evDay = ''
    try {
      evDay = String(ev.get('day') || '')
    } catch (err) {}
    var dayOk = false
    try {
      var d = $app.findRecordById('plan_days', evDay)
      dayOk = !!(d && d.get('is_published'))
    } catch (err) {
      dayOk = false
    }
    if (!dayOk) return deny()
    var getS = function (rec, name) {
      try {
        var v = rec.get(name)
        return v === null || v === undefined ? '' : String(v)
      } catch (err) {
        return ''
      }
    }
    var getN = function (rec, name) {
      try {
        var v = rec.get(name)
        if (typeof v === 'number') return v
        if (v === null || v === undefined || String(v).trim() === '') return null
        var n = parseFloat(v)
        return isNaN(n) ? null : n
      } catch (err) {
        return null
      }
    }
    var tips = []
    try {
      var raw = ev.get('tips')
      if (raw && typeof raw !== 'string' && typeof raw.length === 'number') {
        for (var k = 0; k < raw.length; k++) {
          var t = raw[k]
          if (t === null || t === undefined) continue
          var ts = typeof t === 'string' ? t : t && t.text !== undefined ? String(t.text) : ''
          if (ts.trim() !== '') tips.push(ts)
        }
      } else if (typeof raw === 'string' && raw.trim() !== '') {
        tips.push(raw)
      }
    } catch (err) {}
    var evEnds = getS(ev, 'ends_at')
    var evSlug = getS(ev, 'slug')
    var plain = {
      id: String(ev.id),
      title: getS(ev, 'title'),
      type: getS(ev, 'type'),
      startsAt: getS(ev, 'starts_at'),
      endsAt: evEnds === '' ? null : evEnds,
      updated: getS(ev, 'updated'),
      placeName: getS(ev, 'place_name') === '' ? null : getS(ev, 'place_name'),
      address: getS(ev, 'address') === '' ? null : getS(ev, 'address'),
      lat: getN(ev, 'lat'),
      lng: getN(ev, 'lng'),
      description: getS(ev, 'description') === '' ? null : getS(ev, 'description'),
      tips: tips,
    }
    var now = ''
    try {
      now = new Date().toISOString()
    } catch (err) {
      now = ''
    }
    var ics = ical.buildCalendar({ name: plain.title, slug: evSlug, events: [plain], now: now })
    if (ics.split('BEGIN:VEVENT').length - 1 !== 1) return deny()
    try {
      e.response.header().set('Content-Type', 'text/calendar; charset=utf-8')
      e.response
        .header()
        .set('Content-Disposition', 'attachment; filename="wydarzenie-' + ical.safeSlug(evSlug) + '.ics"')
      e.response.header().set('Cache-Control', 'private, max-age=300')
      e.response.header().set('X-Robots-Tag', 'noindex')
    } catch (err) {}
    return e.string(200, ics)
  } catch (err) {
    return deny()
  }
})
