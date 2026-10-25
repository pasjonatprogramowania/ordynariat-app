// C-01: testy jednostkowe generatora ICS (bez Dockera).
// Moduł CommonJS ładowany przez createRequire z ../hooks/lib/ical.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ical = require('../hooks/lib/ical.js')

const NOW = '2027-08-10T12:00:00.000Z'

function ev(overrides = {}) {
  return {
    id: 'ev1',
    title: 'Msza polowa',
    type: 'mass',
    startsAt: '2027-08-15 04:00:00.000Z',
    endsAt: '2027-08-15 05:30:00.000Z',
    updated: '2027-08-10 12:00:00.000Z',
    placeName: 'Ołtarz polowy',
    address: 'ul. Leśna 1',
    lat: 52.23,
    lng: 21.01,
    description: 'Opis wydarzenia',
    tips: ['Weź wodę', 'Przyjdź wcześniej'],
    ...overrides,
  }
}

function unfold(ics) {
  return ics.replace(/\r\n /g, '')
}

function physicalLines(ics) {
  return ics.split('\r\n')
}

test('dwa wydarzenia → dwa VEVENT, DTSTART, CRLF, koniec END:VCALENDAR', () => {
  const ics = ical.buildCalendar({
    name: 'Pielgrzymka',
    slug: 'pielgrzymka',
    events: [ev({ id: 'a1' }), ev({ id: 'a2', type: 'prayer', title: 'Apel' })],
    now: NOW,
  })
  assert.equal(ics.split('BEGIN:VEVENT').length - 1, 2)
  assert.equal(ics.split('END:VEVENT').length - 1, 2)
  assert.ok(ics.includes('DTSTART:20270815T040000Z'))
  assert.ok(!/[^\r]\n/.test(ics), 'bez samotnych LF')
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'))
})

test('linie fizyczne ≤75 oktetów; polskie znaki po rozwinięciu identyczne, bez U+FFFD', () => {
  const longPl =
    'Zażółć gęślą jaźń — opis z polskimi znakami diakrytycznymi, który jest długi: ' + 'ąęłńóśźż '.repeat(12)
  const ics = ical.buildCalendar({ name: 'P', slug: 'p', events: [ev({ description: longPl })], now: NOW })
  for (const line of physicalLines(ics)) {
    if (line === '') continue
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `linia >75 oktetów: ${line.slice(0, 40)}`)
  }
  const unfolded = unfold(ics)
  assert.ok(!unfolded.includes('�'), 'znak zastępczy — przecięty znak wielobajtowy')
  assert.ok(unfolded.includes('DESCRIPTION:' + ical.escapeText(longPl)))
})

test('kontynuacja zaczyna się od spacji po każdym CRLF wewnątrz linii logicznej', () => {
  const folded = ical.foldLine('X:' + 'ż'.repeat(100))
  const parts = folded.split('\r\n')
  assert.ok(parts.length > 1)
  for (let i = 1; i < parts.length; i++) assert.ok(parts[i].startsWith(' '))
})

test('brak endsAt → DTEND = DTSTART + 60 minut', () => {
  const ics = ical.buildCalendar({ name: 'P', slug: 'p', events: [ev({ endsAt: null })], now: NOW })
  assert.ok(ics.includes('DTSTART:20270815T040000Z'))
  assert.ok(ics.includes('DTEND:20270815T050000Z'))
  assert.equal(ical.FALLBACK_DURATION_MINUTES, 60)
})

test('mass → SUMMARY:Msza — … i CATEGORIES:mass', () => {
  const ics = ical.buildCalendar({ name: 'P', slug: 'p', events: [ev({ title: 'Polowa' })], now: NOW })
  assert.ok(unfold(ics).includes('SUMMARY:Msza — Polowa'))
  assert.ok(ics.includes('CATEGORIES:mass'))
})

test('nieznany typ → Inne, bez wyjątku', () => {
  const ics = ical.buildCalendar({ name: 'P', slug: 'p', events: [ev({ type: 'nieznane' })], now: NOW })
  assert.ok(unfold(ics).includes('SUMMARY:Inne — Msza polowa'))
})

test('escapowanie przecinka, średnika, backslasha i nowej linii', () => {
  const ics = unfold(
    ical.buildCalendar({
      name: 'P',
      slug: 'p',
      events: [ev({ title: 'A,B;C\\D', description: 'linia1\nlinia2' })],
      now: NOW,
    }),
  )
  assert.ok(ics.includes('SUMMARY:Msza — A\\,B\\;C\\\\D'))
  assert.ok(
    ics.includes('DESCRIPTION:Opis wydarzenia\\n- Weź wodę\\n- Przyjdź wcześniej') ||
      ics.includes('linia1\\nlinia2'),
  )
})

test('LAST-MODIFIED = updated, SEQUENCE:0', () => {
  const ics = ical.buildCalendar({ name: 'P', slug: 'p', events: [ev()], now: NOW })
  assert.ok(ics.includes('LAST-MODIFIED:20270810T120000Z'))
  assert.ok(ics.includes('SEQUENCE:0'))
})

test('nieparsowalne startsAt → 0 VEVENT, kalendarz nadal poprawny, bez wyjątku', () => {
  const ics = ical.buildCalendar({ name: 'P', slug: 'p', events: [ev({ startsAt: 'nie-data' })], now: NOW })
  assert.equal(ics.split('BEGIN:VEVENT').length - 1, 0)
  assert.ok(ics.includes('BEGIN:VCALENDAR'))
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'))
})

test('prywatność: e-mail i telefon w opisie nie trafiają do feedu', () => {
  const ics = ical.buildCalendar({
    name: 'P',
    slug: 'p',
    events: [ev({ description: 'Kontakt jan.kowalski@example.com tel +48 123 456 789' })],
    now: NOW,
  })
  assert.ok(
    !/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(
      unfold(ics)
        .split('\r\n')
        .filter((l) => l.startsWith('DESCRIPTION:'))
        .join(''),
    ),
    'e-mail w DESCRIPTION',
  )
  assert.ok(!ics.includes('jan.kowalski'), 'oryginalny adres w feedzie')
  const unfolded = unfold(ics)
  const descLines = unfolded.split('\r\n').filter((l) => l.startsWith('DESCRIPTION:'))
  assert.equal(descLines.length, 1)
  assert.ok(!/\d{9}/.test(descLines[0]), '9 cyfr pod rząd w DESCRIPTION')
  assert.ok(descLines[0].includes('[dane ukryte]'))
})

test('toUtcStamp: format PB i ISO → UTC; invalid → null', () => {
  assert.equal(ical.toUtcStamp('2027-08-15 04:00:00.000Z'), '20270815T040000Z')
  assert.equal(ical.toUtcStamp('2027-08-15T04:00:00.000Z'), '20270815T040000Z')
  assert.equal(ical.toUtcStamp(null), null)
  assert.equal(ical.toUtcStamp(''), null)
  assert.equal(ical.toUtcStamp('nie-data'), null)
})

test('typeLabel: słownik typów + Inne dla pustych', () => {
  assert.equal(ical.typeLabel('departure'), 'Wymarsz')
  assert.equal(ical.typeLabel('transport'), 'Przejazd')
  assert.equal(ical.typeLabel('other'), 'Inne')
  assert.equal(ical.typeLabel(''), 'Inne')
  assert.equal(ical.typeLabel(null), 'Inne')
})

test('buildEvent: UID z domeną, GEO, LOCATION, tips jako linie', () => {
  const block = ical.buildEvent(ev(), { now: NOW })
  assert.ok(block.includes('UID:ev1@ordynariat.example.org'))
  assert.ok(block.includes('GEO:52.23;21.01'))
  assert.ok(block.includes('LOCATION:Ołtarz polowy\\, ul. Leśna 1'))
  assert.ok(unfold(block).includes('DESCRIPTION:Opis wydarzenia\\n- Weź wodę\\n- Przyjdź wcześniej'))
})
