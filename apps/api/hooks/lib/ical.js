// Generator ICS (RFC 5545) dla feedu kalendarza (C-01/C-02).
// Czysty CommonJS, zero zależności: ten sam plik ładuje JSVM PocketBase
// (require(__hooks + "/lib/ical.js") wewnątrz handlera) i testy Node.
// FALLBACK_DURATION_MINUTES (60) odpowiada EVENT_FALLBACK_DURATION_MINUTES
// z packages/shared — JSVM nie importuje TypeScriptu, więc wartość jest
// powtórzona tylko tutaj.
'use strict'

var FALLBACK_DURATION_MINUTES = 60
var ICAL_DOMAIN = 'ordynariat.example.org'
var REDACTED = '[dane ukryte]'

var TYPE_LABELS = {
  departure: 'Wymarsz',
  mass: 'Msza',
  meal: 'Posiłek',
  rest: 'Odpoczynek',
  prayer: 'Modlitwa',
  transport: 'Przejazd',
  other: 'Inne',
}

var PL_MAP = {
  ą: 'a',
  ć: 'c',
  ę: 'e',
  ł: 'l',
  ń: 'n',
  ó: 'o',
  ś: 's',
  ź: 'z',
  ż: 'z',
}

function pad(n, len) {
  var s = String(n)
  var want = len || 2
  while (s.length < want) s = '0' + s
  return s
}

// Format PocketBase "2027-08-15 04:00:00.000Z" → wejście ISO dla Date.parse.
function normDateInput(value) {
  if (value === null || value === undefined) return null
  var s = String(value).trim()
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) s = s.replace(' ', 'T')
  return s
}

// Znacznik UTC "YYYYMMDDTHHMMSSZ"; null dla null/''/nie-daty.
function toUtcStamp(value) {
  var s = normDateInput(value)
  if (!s) return null
  if (!/\d{4}/.test(s)) return null
  var ms = Date.parse(s)
  if (isNaN(ms)) return null
  var d = new Date(ms)
  return (
    pad(d.getUTCFullYear(), 4) +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    'T' +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds()) +
    'Z'
  )
}

// RFC 5545 § 3.3.11. Kolejność istotna: najpierw backslash.
function escapeText(value) {
  if (value === null || value === undefined) return ''
  var s = String(value)
  s = s.split('\\').join('\\\\')
  s = s.split(';').join('\\;')
  s = s.split(',').join('\\,')
  s = s.split('\r\n').join('\n')
  s = s.split('\r').join('')
  s = s.split('\n').join('\\n')
  return s
}

// Dzielenie na punkty kodowe bez for...of (bezpieczne w goja):
// para surrogate nigdy nie jest przecięta.
function splitCodePoints(s) {
  var out = []
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      var d = s.charCodeAt(i + 1)
      if (d >= 0xdc00 && d <= 0xdfff) {
        out.push(s.slice(i, i + 2))
        i++
        continue
      }
    }
    out.push(s.charAt(i))
  }
  return out
}

function charBytes(ch) {
  if (ch.length === 2) return 4 // para surrogate → punkt spoza BMP
  var c = ch.charCodeAt(0)
  if (c < 0x80) return 1
  if (c < 0x800) return 2
  return 3
}

// Składanie linii do ≤75 OKTETÓW UTF-8; kontynuacja od jednej spacji.
function foldLine(line) {
  var src = String(line === null || line === undefined ? '' : line)
  var parts = []
  var cur = ''
  var bytes = 0
  var cps = splitCodePoints(src)
  for (var i = 0; i < cps.length; i++) {
    var bl = charBytes(cps[i])
    if (bytes + bl > 75) {
      parts.push(cur)
      cur = ' '
      bytes = 1
    }
    cur += cps[i]
    bytes += bl
  }
  parts.push(cur)
  return parts.join('\r\n')
}

function typeLabel(type) {
  var t = type === null || type === undefined ? '' : String(type)
  return TYPE_LABELS[t] || 'Inne'
}

var EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
var PHONE_RE = /\+?\(?\d[\d\s\-().]{6,}\d/g
var BARE_DIGITS_RE = /\d{9,}/g

// Usuwa e-maile i ciągi telefonów (9+ cyfr). Daty ("2027-08-15 …")
// nie są telefonami — prefiks daty jest pomijany.
function redactContacts(text) {
  if (text === null || text === undefined) return ''
  var s = String(text)
  s = s.replace(EMAIL_RE, REDACTED)
  s = s.replace(PHONE_RE, function (m) {
    var digits = m.replace(/\D/g, '')
    if (digits.length < 9) return m
    if (/^\d{4}-\d{2}-\d{2}/.test(m)) return m
    return REDACTED
  })
  s = s.replace(BARE_DIGITS_RE, REDACTED)
  return s
}

// Bezpieczna nazwa pliku: małe litery, [a-z0-9-], max 80 znaków.
function safeSlug(value) {
  var s = value === null || value === undefined ? '' : String(value).toLowerCase()
  var r = ''
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i)
    r += PL_MAP[ch] || ch
  }
  r = r
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '')
    .slice(0, 80)
  if (!r) r = 'plan'
  return r
}

// Zwraca blok VEVENT (linie poskładane, bez BEGIN/END w środku)
// albo null, gdy wydarzenie ma być pominięte (nieparsowalne startsAt).
function buildEvent(event, opts) {
  if (!event) return null
  var id = event.id === null || event.id === undefined ? '' : String(event.id)
  if (!id) return null
  var startStamp = toUtcStamp(event.startsAt)
  if (!startStamp) return null
  var endStamp = toUtcStamp(event.endsAt)
  if (!endStamp) {
    var startMs = Date.parse(normDateInput(event.startsAt))
    if (isNaN(startMs)) return null
    endStamp = toUtcStamp(new Date(startMs + FALLBACK_DURATION_MINUTES * 60000).toISOString())
    if (!endStamp) return null
  }
  var nowRaw = opts && opts.now !== undefined && opts.now !== null ? opts.now : new Date().toISOString()
  var dtstamp = toUtcStamp(nowRaw) || toUtcStamp(new Date().toISOString())
  var lastmod = toUtcStamp(event.updated) || dtstamp
  var label = typeLabel(event.type)
  var title = event.title === null || event.title === undefined ? '' : String(event.title)
  var rawType = event.type === null || event.type === undefined ? '' : String(event.type)

  var lines = []
  lines.push('UID:' + escapeText(id + '@' + ICAL_DOMAIN))
  lines.push('DTSTAMP:' + dtstamp)
  lines.push('DTSTART:' + startStamp)
  lines.push('DTEND:' + endStamp)
  lines.push('SEQUENCE:0')
  lines.push('LAST-MODIFIED:' + lastmod)
  lines.push('SUMMARY:' + escapeText(redactContacts(label + ' — ' + title)))
  lines.push('CATEGORIES:' + escapeText(rawType))

  var locParts = []
  if (event.placeName !== null && event.placeName !== undefined && String(event.placeName).trim() !== '') {
    locParts.push(String(event.placeName).trim())
  }
  if (event.address !== null && event.address !== undefined && String(event.address).trim() !== '') {
    locParts.push(String(event.address).trim())
  }
  if (locParts.length > 0) lines.push('LOCATION:' + escapeText(redactContacts(locParts.join(', '))))

  if (
    typeof event.lat === 'number' &&
    typeof event.lng === 'number' &&
    isFinite(event.lat) &&
    isFinite(event.lng)
  ) {
    lines.push('GEO:' + event.lat + ';' + event.lng)
  }

  var descParts = []
  if (
    event.description !== null &&
    event.description !== undefined &&
    String(event.description).trim() !== ''
  ) {
    descParts.push(String(event.description))
  }
  if (event.tips && typeof event.tips.length === 'number') {
    for (var i = 0; i < event.tips.length; i++) {
      var tip = event.tips[i]
      if (tip === null || tip === undefined) continue
      var ts = typeof tip === 'string' ? tip : tip && tip.text !== undefined ? String(tip.text) : ''
      if (ts.trim() !== '') descParts.push('- ' + ts.trim())
    }
  }
  if (descParts.length > 0) lines.push('DESCRIPTION:' + escapeText(redactContacts(descParts.join('\n'))))

  var out = []
  for (var j = 0; j < lines.length; j++) out.push(foldLine(lines[j]))
  return 'BEGIN:VEVENT\r\n' + out.join('\r\n') + '\r\nEND:VEVENT'
}

function buildCalendar(input) {
  input = input || {}
  var name =
    input.name === null || input.name === undefined || String(input.name) === ''
      ? 'Pielgrzymka'
      : String(input.name)
  var events = input.events || []
  var out = []
  out.push(foldLine('BEGIN:VCALENDAR'))
  out.push(foldLine('VERSION:2.0'))
  out.push(foldLine('PRODID:-//Ordynariat Polowy WP//Pielgrzym//PL'))
  out.push(foldLine('CALSCALE:GREGORIAN'))
  out.push(foldLine('METHOD:PUBLISH'))
  out.push(foldLine('X-WR-CALNAME:' + escapeText(name)))
  // Podpowiedź dla kalendarzy subskrybowanych (RFC 7986): odświeżaj co godzinę,
  // żeby zmiany planu w aplikacji trafiały do kalendarza tego samego dnia.
  out.push(foldLine('REFRESH-INTERVAL;VALUE=DURATION:PT1H'))
  out.push(foldLine('X-PUBLISHED-TTL:PT1H'))
  for (var i = 0; i < events.length; i++) {
    if (!events[i]) continue
    var block = null
    try {
      block = buildEvent(events[i], { now: input.now })
    } catch (err) {
      block = null
    }
    if (block) out.push(block)
  }
  out.push(foldLine('END:VCALENDAR'))
  return out.join('\r\n') + '\r\n'
}

module.exports = {
  FALLBACK_DURATION_MINUTES: FALLBACK_DURATION_MINUTES,
  escapeText: escapeText,
  foldLine: foldLine,
  toUtcStamp: toUtcStamp,
  typeLabel: typeLabel,
  buildEvent: buildEvent,
  buildCalendar: buildCalendar,
  redactContacts: redactContacts,
  safeSlug: safeSlug,
}
