import { test } from 'node:test'
import assert from 'node:assert/strict'
import helpers from '../hooks/lib/chatHelpers.js'

test('sanitizeText usuwa znaki sterujące i trimuje', () => {
  const dirty = '  hej\u0000\u0007\u001F świat  '
  assert.equal(helpers.sanitizeText(dirty), 'hej świat')
})

test('extractLinks wyciąga unikalne http(s) i ucina interpunkcję', () => {
  const links = helpers.extractLinks('zobacz https://a.pl, i https://b.pl) oraz https://a.pl')
  assert.deepEqual(links, ['https://a.pl', 'https://b.pl'])
})

test('extractLinks zwraca pustą tablicę bez linków', () => {
  assert.deepEqual(helpers.extractLinks('brak linków'), [])
})

test('stałe limitów są zdefiniowane', () => {
  assert.equal(helpers.MAX_BODY, 4000)
  assert.equal(helpers.MAX_ATTACHMENTS, 10)
})

test('formatDisplayName formatuje wyłącznie Imię N. bez pełnego nazwiska i e-maila', () => {
  assert.equal(helpers.formatDisplayName('Jan', 'Kowalski', 'Uczestnik'), 'Jan K.')
  assert.equal(helpers.formatDisplayName('Anna', '', 'Uczestnik'), 'Anna')
  assert.equal(helpers.formatDisplayName('', '', 'Organizator'), 'Organizator')
  assert.equal(helpers.formatDisplayName('jan@example.com', 'Nowak', 'Organizator'), 'Organizator')
})

test('buildDmPairKey sortuje uczestników deterministycznie w ramach pielgrzymki', () => {
  assert.equal(helpers.buildDmPairKey('pg1', 'uB', 'uA'), 'pg1:uA:uB')
  assert.equal(helpers.buildDmPairKey('pg1', 'uA', 'uB'), 'pg1:uA:uB')
  assert.equal(helpers.buildDmPairKey('pg1', 'uA', 'uA'), '')
})

test('normalizeMentions wykrywa @all/@wszyscy oraz poprawną listę ID', () => {
  assert.deepEqual(helpers.normalizeMentions(['u1', 'u1', 'u2'], 'Cześć @all!'), ['u1', 'u2', 'all'])
  assert.deepEqual(helpers.normalizeMentions('["u3"]', 'Hej @Wszyscy'), ['u3', 'all'])
  assert.deepEqual(helpers.normalizeMentions(null, 'zwykła wiadomość'), [])
})

test('normalizeMentions dekoduje pole JSON zwracane przez PocketBase jako tablica bajtów (ADR-0060: serwer nie widzi treści)', () => {
  const bytes = (s) => Array.from(Buffer.from(s, 'utf8'))
  assert.deepEqual(helpers.normalizeMentions(bytes('["all"]'), ''), ['all'])
  assert.deepEqual(helpers.normalizeMentions(bytes('["u1","u2"]'), ''), ['u1', 'u2'])
  assert.deepEqual(helpers.normalizeMentions(bytes('[]'), ''), [])
})

test('computeExpiresAt oblicza presety wygasania i obsługuje bezterminowo', () => {
  const base = Date.parse('2026-11-12T10:00:00.000Z')
  assert.equal(helpers.computeExpiresAt('24h', base), '2026-11-13T10:00:00.000Z')
  assert.equal(helpers.computeExpiresAt('7d', base), '2026-11-19T10:00:00.000Z')
  assert.equal(helpers.computeExpiresAt('30d', base), '2026-12-12T10:00:00.000Z')
  assert.equal(helpers.computeExpiresAt('never', base), '')
})

test('isRoomMember ściśle izoluje pokój direct nawet dla superadmina i admina spoza pary', () => {
  const mkRec = (data) => ({
    get: (k) => data[k],
    getString: (k) => (typeof data[k] === 'string' ? data[k] : JSON.stringify(data[k] ?? '')),
  })
  const dmRoom = mkRec({
    pilgrimage: 'pg1',
    group: '',
    room_type: 'direct',
    dm_participants: ['u1', 'u2'],
  })
  const fakeApp = {
    findRecordById: (_col, id) =>
      mkRec({ id, is_superadmin: true, role: 'admin', assigned_pilgrimage: 'pg1' }),
    findRecordsByFilter: () => [],
  }
  assert.equal(helpers.isRoomMember(fakeApp, dmRoom, 'u1', 'user'), true)
  assert.equal(helpers.isRoomMember(fakeApp, dmRoom, 'u2', 'admin'), true)
  assert.equal(helpers.isRoomMember(fakeApp, dmRoom, 'uAdmin', 'admin'), false)
  assert.equal(helpers.isRoomMember(fakeApp, dmRoom, 'u3', 'user'), false)
})
