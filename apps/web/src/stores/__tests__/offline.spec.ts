import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Person, PilgrimageDocument, Prayer, Song } from '@ordynariat/shared'
import { OFFLINE_STORAGE_KEY, useOfflineStore } from '../offline'

const song = (overrides: Partial<Song> = {}): Song => ({
  id: 'song-1',
  pilgrimage: 'pil-1',
  slug: 'testowa-piesn',
  title: 'Testowa pieśń',
  category: 'Pieśń',
  lines: [{ text: 'Linia', chords: 'D' }],
  isPublished: true,
  ...overrides,
})

const prayer = (overrides: Partial<Prayer> = {}): Prayer => ({
  id: 'prayer-1',
  pilgrimage: 'pil-1',
  slug: 'ojcze-nasz',
  title: 'Ojcze nasz',
  category: 'Podstawowe',
  body: 'Ojcze nasz, któryś jest w niebie',
  isPublished: true,
  ...overrides,
})

describe('useOfflineStore', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('przypina i odpina pieśń', () => {
    const offline = useOfflineStore()

    expect(offline.isSongPinned('pil-1', 'testowa-piesn')).toBe(false)
    offline.pinSong(song())
    expect(offline.isSongPinned('pil-1', 'testowa-piesn')).toBe(true)
    expect(offline.songCount).toBe(1)

    offline.unpinSong('pil-1', 'testowa-piesn')
    expect(offline.isSongPinned('pil-1', 'testowa-piesn')).toBe(false)
    expect(offline.songCount).toBe(0)
  })

  it('przypina i odpina modlitwę', () => {
    const offline = useOfflineStore()

    offline.pinPrayer(prayer())
    expect(offline.isPrayerPinned('pil-1', 'ojcze-nasz')).toBe(true)
    expect(offline.prayerCount).toBe(1)

    offline.unpinPrayer('pil-1', 'ojcze-nasz')
    expect(offline.isPrayerPinned('pil-1', 'ojcze-nasz')).toBe(false)
    expect(offline.prayerCount).toBe(0)
  })

  it('trzyma najwyżej 100 pieśni i usuwa najdawniej otwartą', () => {
    vi.useFakeTimers()
    try {
      const offline = useOfflineStore()
      for (let i = 0; i < 101; i += 1) {
        vi.setSystemTime(new Date(Date.UTC(2026, 0, 1) + i * 1000))
        offline.pinSong(song({ id: `song-${i}`, slug: `piesn-${i}` }))
      }

      expect(offline.songCount).toBe(100)
      expect(offline.isSongPinned('pil-1', 'piesn-0')).toBe(false)
      expect(offline.isSongPinned('pil-1', 'piesn-100')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ponowne otwarcie pieśni odświeża jej miejsce w limicie', () => {
    vi.useFakeTimers()
    try {
      const offline = useOfflineStore()
      for (let i = 0; i < 100; i += 1) {
        vi.setSystemTime(new Date(Date.UTC(2026, 0, 1) + i * 1000))
        offline.pinSong(song({ id: `song-${i}`, slug: `piesn-${i}` }))
      }
      vi.setSystemTime(new Date(Date.UTC(2026, 0, 2)))
      offline.pinSong(song({ id: 'song-0', slug: 'piesn-0' }))
      vi.setSystemTime(new Date(Date.UTC(2026, 0, 3)))
      offline.pinSong(song({ id: 'song-new', slug: 'piesn-new' }))

      expect(offline.isSongPinned('pil-1', 'piesn-0')).toBe(true)
      expect(offline.isSongPinned('pil-1', 'piesn-1')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('zapisuje pełną migawkę ze znacznikiem czasu', () => {
    const offline = useOfflineStore()
    offline.pinSong(song({ title: 'Pełny tytuł' }))

    const raw = localStorage.getItem(OFFLINE_STORAGE_KEY)
    expect(raw).toContain('Pełny tytuł')
    const parsed = JSON.parse(raw ?? '') as {
      songs: Record<string, { song: Song; savedAt: string }>
    }
    expect(parsed.songs['pil-1:testowa-piesn']?.song.title).toBe('Pełny tytuł')
    expect(typeof parsed.songs['pil-1:testowa-piesn']?.savedAt).toBe('string')
  })

  it('odtwarza stan z localStorage w nowej instancji', () => {
    const first = useOfflineStore()
    first.pinSong(song())
    first.pinPrayer(prayer())
    first.setLastSyncAt('2026-11-03T10:00:00.000Z')

    setActivePinia(createPinia())
    const second = useOfflineStore()

    expect(second.isSongPinned('pil-1', 'testowa-piesn')).toBe(true)
    expect(second.isPrayerPinned('pil-1', 'ojcze-nasz')).toBe(true)
    expect(second.savedSongs[0]?.song.title).toBe('Testowa pieśń')
    expect(second.lastSyncAt).toBe('2026-11-03T10:00:00.000Z')
  })

  it('NEGATYWNY: uszkodzony JSON daje pusty stan zamiast wyjątku', () => {
    localStorage.setItem(OFFLINE_STORAGE_KEY, 'to nie jest json{')

    setActivePinia(createPinia())
    const offline = useOfflineStore()

    expect(offline.songCount).toBe(0)
    expect(offline.prayerCount).toBe(0)
    expect(offline.lastSyncAt).toBeNull()
  })

  it('NEGATYWNY: obcy kształt danych jest ignorowany', () => {
    localStorage.setItem(
      OFFLINE_STORAGE_KEY,
      JSON.stringify({ songs: { x: { song: { title: 42 }, savedAt: 7 } }, prayers: [], lastSyncAt: 123 }),
    )

    setActivePinia(createPinia())
    const offline = useOfflineStore()

    expect(offline.songCount).toBe(0)
    expect(offline.prayerCount).toBe(0)
    expect(offline.lastSyncAt).toBeNull()
    // Prawidłowy wpis po uszkodzonym działa dalej.
    offline.pinSong(song())
    expect(offline.isSongPinned('pil-1', 'testowa-piesn')).toBe(true)
  })

  it('NEGATYWNY: brak localStorage nie rzuca wyjątku', () => {
    vi.stubGlobal('localStorage', undefined)
    try {
      setActivePinia(createPinia())
      const offline = useOfflineStore()

      expect(() => offline.pinSong(song())).not.toThrow()
      expect(offline.isSongPinned('pil-1', 'testowa-piesn')).toBe(true)
      expect(() => offline.clear()).not.toThrow()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('odpięcie nieznanego slugu nie robi nic', () => {
    const offline = useOfflineStore()

    expect(() => offline.unpinSong('pil-1', 'nie-ma')).not.toThrow()
    expect(() => offline.unpinPrayer('pil-1', 'nie-ma')).not.toThrow()
    expect(offline.songCount).toBe(0)
  })

  it('clear() usuwa wszystko', () => {
    const offline = useOfflineStore()
    offline.pinSong(song())
    offline.pinPrayer(prayer())
    offline.setLastSyncAt('2026-11-03T10:00:00.000Z')

    offline.clear()

    expect(offline.songCount).toBe(0)
    expect(offline.prayerCount).toBe(0)
    expect(offline.lastSyncAt).toBeNull()
  })

  const person = (overrides: Partial<Person> = {}): Person => ({
    id: 'person-1',
    pilgrimage: 'pil-1',
    name: 'Jan Przykładowy',
    role: 'Koordynator',
    phone: '+48 000 000 001',
    email: 'jan@example.com',
    ...overrides,
  })

  const document = (overrides: Partial<PilgrimageDocument> = {}): PilgrimageDocument => ({
    id: 'doc-1',
    pilgrimage: 'pil-1',
    name: 'Regulamin',
    fileUrl: 'https://example.com/regulamin.pdf',
    isPublished: true,
    ...overrides,
  })

  it('savePilgrimageData zapisuje kontakty i dokumenty ze znacznikiem czasu', () => {
    const offline = useOfflineStore()
    offline.savePilgrimageData('pil-1', { contacts: [person()], documents: [document()] })

    expect(offline.contactCount).toBe(1)
    expect(offline.documentCount).toBe(1)
    expect(offline.personalSavedAt).not.toBeNull()

    const raw = localStorage.getItem(OFFLINE_STORAGE_KEY)
    expect(raw).toContain('Jan Przykładowy')
    expect(raw).toContain('Regulamin')
  })

  it('savePilgrimageData odtwarza się z localStorage w nowej instancji', () => {
    const first = useOfflineStore()
    first.pinSong(song())
    first.savePilgrimageData('pil-1', { contacts: [person()], documents: [document()] })

    setActivePinia(createPinia())
    const second = useOfflineStore()

    expect(second.isSongPinned('pil-1', 'testowa-piesn')).toBe(true)
    expect(second.contacts[0]?.name).toBe('Jan Przykładowy')
    expect(second.documents[0]?.name).toBe('Regulamin')
    expect(second.personalSavedAt).not.toBeNull()
  })

  it('clearPersonal usuwa kontakty i dokumenty, ale zostawia pieśni i modlitwy', () => {
    const offline = useOfflineStore()
    offline.pinSong(song())
    offline.pinPrayer(prayer())
    offline.setLastSyncAt('2026-11-03T10:00:00.000Z')
    offline.savePilgrimageData('pil-1', { contacts: [person()], documents: [document()] })

    offline.clearPersonal()

    expect(offline.contactCount).toBe(0)
    expect(offline.documentCount).toBe(0)
    expect(offline.personalSavedAt).toBeNull()
    expect(offline.isSongPinned('pil-1', 'testowa-piesn')).toBe(true)
    expect(offline.isPrayerPinned('pil-1', 'ojcze-nasz')).toBe(true)
    expect(offline.lastSyncAt).toBe('2026-11-03T10:00:00.000Z')
  })

  it('zapis danych nowej pielgrzymki zastępuje migawkę poprzedniej (dane osobowe nie gromadzą się)', () => {
    const offline = useOfflineStore()
    offline.saveContacts('pil-1', [person({ id: 'c-1' })])
    offline.saveDocuments('pil-1', [document({ id: 'd-1' })])
    offline.saveContacts('pil-2', [person({ id: 'c-2', pilgrimage: 'pil-2', name: 'Anna Druga' })])
    offline.saveDocuments('pil-2', [document({ id: 'd-2', pilgrimage: 'pil-2' })])

    expect(offline.contactsFor('pil-1')).toEqual([])
    expect(offline.documentsFor('pil-1')).toEqual([])
    expect(offline.contactsFor('pil-2').map((p) => p.id)).toEqual(['c-2'])
    expect(offline.documentsFor('pil-2').map((d) => d.id)).toEqual(['d-2'])
    expect(offline.contactCount).toBe(1)
    expect(offline.documentCount).toBe(1)
  })

  it('zapis odrzuca obce wpisy znalezione w tej samej paczce', () => {
    const offline = useOfflineStore()
    offline.saveContacts('pil-1', [person({ id: 'c-1' }), person({ id: 'c-x', pilgrimage: 'pil-2' })])

    expect(offline.contactsFor('pil-1').map((p) => p.id)).toEqual(['c-1'])
    expect(offline.contactCount).toBe(1)
  })

  it('zapis kontaktów nowej pielgrzymki usuwa dokumenty poprzedniej (jedna pielgrzymka na urządzeniu)', () => {
    const offline = useOfflineStore()
    offline.saveContacts('pil-1', [person({ id: 'c-1' })])
    offline.saveDocuments('pil-1', [document({ id: 'd-1' })])
    offline.saveContacts('pil-2', [person({ id: 'c-2', pilgrimage: 'pil-2', name: 'Anna Druga' })])

    expect(offline.contactsFor('pil-1')).toEqual([])
    expect(offline.documentsFor('pil-1')).toEqual([])
    expect(offline.contactsFor('pil-2').map((p) => p.id)).toEqual(['c-2'])
    expect(offline.contactCount).toBe(1)
    expect(offline.documentCount).toBe(0)
  })

  it('zapis dokumentów nowej pielgrzymki usuwa kontakty poprzedniej', () => {
    const offline = useOfflineStore()
    offline.saveContacts('pil-1', [person({ id: 'c-1' })])
    offline.saveDocuments('pil-2', [document({ id: 'd-2', pilgrimage: 'pil-2' })])

    expect(offline.contactCount).toBe(0)
    expect(offline.contactsFor('pil-1')).toEqual([])
    expect(offline.documentsFor('pil-2').map((d) => d.id)).toEqual(['d-2'])
    expect(offline.documentCount).toBe(1)
  })

  it('zapis tej samej pielgrzymki zostawia drugą kategorię', () => {
    const offline = useOfflineStore()
    offline.saveContacts('pil-1', [person({ id: 'c-1' })])
    offline.saveDocuments('pil-1', [document({ id: 'd-1' })])
    offline.saveContacts('pil-1', [person({ id: 'c-2' })])

    expect(offline.contactsFor('pil-1').map((p) => p.id)).toEqual(['c-2'])
    expect(offline.documentsFor('pil-1').map((d) => d.id)).toEqual(['d-1'])
  })

  it('ponowny zapis tej samej pielgrzymki podmienia jej wpisy, nie dopisuje do nich', () => {
    const offline = useOfflineStore()
    offline.saveContacts('pil-1', [person({ id: 'c-1' })])
    offline.saveContacts('pil-1', [person({ id: 'c-2' })])

    expect(offline.contactsFor('pil-1').map((p) => p.id)).toEqual(['c-2'])
  })

  it('NEGATYWNY: kontakty innej pielgrzymki nie są widoczne dla aktywnej', () => {
    const offline = useOfflineStore()
    offline.saveContacts('pil-2', [person({ pilgrimage: 'pil-2' })])

    expect(offline.contactsFor('pil-1')).toEqual([])
  })

  it('NEGATYWNY: wpis bez pielgrzymki w localStorage jest pomijany przy odczycie', () => {
    localStorage.setItem(
      OFFLINE_STORAGE_KEY,
      JSON.stringify({
        songs: {},
        prayers: {},
        lastSyncAt: null,
        contacts: [{ id: 'c-x', name: 'Bez pielgrzymki' }],
        documents: [{ id: 'd-x', name: 'Dokument bez pielgrzymki' }],
        personalSavedAt: null,
      }),
    )

    setActivePinia(createPinia())
    const offline = useOfflineStore()

    expect(offline.contactCount).toBe(0)
    expect(offline.documentCount).toBe(0)
  })

  it('NEGATYWNY: obcy kształt kontaktów i dokumentów jest ignorowany', () => {
    localStorage.setItem(
      OFFLINE_STORAGE_KEY,
      JSON.stringify({
        songs: {},
        prayers: {},
        lastSyncAt: null,
        contacts: [{ id: 42 }],
        documents: 'nie-tablica',
        personalSavedAt: 123,
      }),
    )

    setActivePinia(createPinia())
    const offline = useOfflineStore()

    expect(offline.contactCount).toBe(0)
    expect(offline.documentCount).toBe(0)
    expect(offline.personalSavedAt).toBeNull()
  })

  it('ta sama pieśń z dwóch pielgrzymek nie nadpisuje się nawzajem', () => {
    const offline = useOfflineStore()
    offline.pinSong(song({ pilgrimage: 'pil-1' }))
    offline.pinSong(song({ pilgrimage: 'pil-2', title: 'Pieśń z drugiej pielgrzymki' }))

    expect(offline.isSongPinned('pil-1', 'testowa-piesn')).toBe(true)
    expect(offline.isSongPinned('pil-2', 'testowa-piesn')).toBe(true)
    expect(offline.savedSongs.map((entry) => entry.song.title).sort()).toEqual([
      'Pieśń z drugiej pielgrzymki',
      'Testowa pieśń',
    ])
  })

  it('stara migawka z samym slugiem trafia pod klucz pielgrzymki', () => {
    localStorage.setItem(
      OFFLINE_STORAGE_KEY,
      JSON.stringify({
        songs: { 'testowa-piesn': { song: song(), savedAt: '2026-11-03T10:00:00.000Z' } },
        prayers: {},
        lastSyncAt: null,
        contacts: [],
        documents: [],
        personalSavedAt: null,
      }),
    )
    const offline = useOfflineStore()

    expect(offline.isSongPinned('pil-1', 'testowa-piesn')).toBe(true)
    expect(Object.keys(offline.songs)).toEqual(['pil-1:testowa-piesn'])
  })
})
