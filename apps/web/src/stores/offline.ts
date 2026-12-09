/**
 * Przypięte treści offline - pełne migawki pieśni i modlitw w localStorage.
 *
 * Migawki są niezależne od cache API (TTL): raz zapisana pieśń renderuje się
 * bez sieci, dopóki użytkownik jej nie odepnie. Klucz jest wersjonowany, więc
 * zmiana kształtu danych czyści stare wpisy automatycznie.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Person, PilgrimageDocument, Prayer, Song } from '@ordynariat/shared'

/** Wersjonowany klucz migawek - podbicie wersji czyści stare wpisy. */
export const OFFLINE_STORAGE_KEY = 'ordynariat:offline:v1'

/** Limit pieśni i modlitw w migawce (ADR-0079) - najdawniej otwarte wypadają pierwsze. */
export const OFFLINE_SNAPSHOT_LIMIT = 100

/** Zostawia najwyżej `limit` wpisów, usuwając te z najstarszym `savedAt`. */
const capEntries = <T extends { savedAt: string }>(entries: Record<string, T>): Record<string, T> => {
  const sorted = Object.entries(entries).sort(([, a], [, b]) => b.savedAt.localeCompare(a.savedAt))
  return Object.fromEntries(sorted.slice(0, OFFLINE_SNAPSHOT_LIMIT))
}

export interface PinnedSong {
  song: Song
  savedAt: string
}

export interface PinnedPrayer {
  prayer: Prayer
  savedAt: string
}

interface OfflineSnapshot {
  songs: Record<string, PinnedSong>
  prayers: Record<string, PinnedPrayer>
  lastSyncAt: string | null
  contacts: Person[]
  documents: PilgrimageDocument[]
  personalSavedAt: string | null
}

const emptySnapshot = (): OfflineSnapshot => ({
  songs: {},
  prayers: {},
  lastSyncAt: null,
  contacts: [],
  documents: [],
  personalSavedAt: null,
})

const storage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/**
 * Klucz wpisu: slug jest unikalny tylko w obrębie pielgrzymki, więc ta sama pieśń
 * z dwóch pielgrzymek nie może nadpisać się nawzajem.
 */
const entryKey = (pilgrimage: string, slug: string): string => `${pilgrimage}:${slug}`

/** Wpis migawki jest ważny, gdy ma pielgrzymkę i tekstowy slug - resztę ignorujemy. */
const isPinnedSong = (value: unknown): value is PinnedSong => {
  if (typeof value !== 'object' || value === null) return false
  const { song, savedAt } = value as { song?: unknown; savedAt?: unknown }
  if (typeof song !== 'object' || song === null) return false
  const { pilgrimage, slug } = song as { pilgrimage?: unknown; slug?: unknown }
  return typeof pilgrimage === 'string' && typeof slug === 'string' && typeof savedAt === 'string'
}

const isPinnedPrayer = (value: unknown): value is PinnedPrayer => {
  if (typeof value !== 'object' || value === null) return false
  const { prayer, savedAt } = value as { prayer?: unknown; savedAt?: unknown }
  if (typeof prayer !== 'object' || prayer === null) return false
  const { pilgrimage, slug } = prayer as { pilgrimage?: unknown; slug?: unknown }
  return typeof pilgrimage === 'string' && typeof slug === 'string' && typeof savedAt === 'string'
}

/**
 * Wpis osoby jest ważny, gdy ma tekstowe id, nazwę i pielgrzymkę - resztę ignorujemy.
 * Wpis bez pielgrzymki nie da się przypisać do ekranu, więc nie trafia do odczytu (ADR-0079 pkt 5).
 */
const isPerson = (value: unknown): value is Person => {
  if (typeof value !== 'object' || value === null) return false
  const { id, name, pilgrimage } = value as { id?: unknown; name?: unknown; pilgrimage?: unknown }
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    typeof name === 'string' &&
    name.length > 0 &&
    typeof pilgrimage === 'string' &&
    pilgrimage.length > 0
  )
}

/** Wpis dokumentu jest ważny, gdy ma tekstowe id, nazwę i pielgrzymkę - resztę ignorujemy. */
const isPilgrimageDocument = (value: unknown): value is PilgrimageDocument => {
  if (typeof value !== 'object' || value === null) return false
  const { id, name, pilgrimage } = value as { id?: unknown; name?: unknown; pilgrimage?: unknown }
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    typeof name === 'string' &&
    name.length > 0 &&
    typeof pilgrimage === 'string' &&
    pilgrimage.length > 0
  )
}

const cleanPeople = (value: unknown): Person[] =>
  Array.isArray(value) ? value.filter(isPerson).map((person) => ({ ...person })) : []

const cleanDocuments = (value: unknown): PilgrimageDocument[] =>
  Array.isArray(value) ? value.filter(isPilgrimageDocument).map((doc) => ({ ...doc })) : []

/**
 * Zostawia wyłącznie wpisy wskazanej pielgrzymki. Na urządzeniu jest jedna
 * pielgrzymka naraz: kontakty i dokumenty dzielą ten sam zakres, więc zapis
 * jednej kategorii dla nowej pielgrzymki usuwa drugą kategorię (ADR-0079 pkt 5).
 */
const onlyPilgrimage = <T extends { pilgrimage: string }>(items: T[], pilgrimageId: string): T[] =>
  items.filter((item) => item.pilgrimage === pilgrimageId).map((item) => ({ ...item }))

/** Czyści listę, gdy należy do innej pielgrzymki niż zapisywana (jedna pielgrzymka naraz). */
const withoutOtherPilgrimage = <T extends { pilgrimage: string }>(items: T[], pilgrimageId: string): T[] =>
  items.every((item) => item.pilgrimage === pilgrimageId) ? items : []

/** Odczyt migawek; uszkodzony albo obcy kształt to pusty stan, nie wyjątek. */
const readSnapshot = (): OfflineSnapshot => {
  const raw = storage()?.getItem(OFFLINE_STORAGE_KEY)
  if (!raw) return emptySnapshot()
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) return emptySnapshot()
    const { songs, prayers, lastSyncAt, contacts, documents, personalSavedAt } =
      value as Partial<OfflineSnapshot>
    const cleanSongs: Record<string, PinnedSong> = {}
    // Klucz liczymy od nowa z treści wpisu: stare migawki (sam slug) trafiają pod klucz pielgrzymki.
    if (typeof songs === 'object' && songs !== null) {
      for (const entry of Object.values(songs)) {
        if (isPinnedSong(entry)) cleanSongs[entryKey(entry.song.pilgrimage, entry.song.slug)] = entry
      }
    }
    const cleanPrayers: Record<string, PinnedPrayer> = {}
    if (typeof prayers === 'object' && prayers !== null) {
      for (const entry of Object.values(prayers)) {
        if (isPinnedPrayer(entry)) cleanPrayers[entryKey(entry.prayer.pilgrimage, entry.prayer.slug)] = entry
      }
    }
    return {
      songs: cleanSongs,
      prayers: cleanPrayers,
      lastSyncAt: typeof lastSyncAt === 'string' ? lastSyncAt : null,
      contacts: cleanPeople(contacts),
      documents: cleanDocuments(documents),
      personalSavedAt: typeof personalSavedAt === 'string' ? personalSavedAt : null,
    }
  } catch {
    return emptySnapshot()
  }
}

export const useOfflineStore = defineStore('offline', () => {
  const songs = ref<Record<string, PinnedSong>>({})
  const prayers = ref<Record<string, PinnedPrayer>>({})
  const lastSyncAt = ref<string | null>(null)
  /**
   * Jawnie zapisane migawki danych osobowych - kontakty i dokumenty (nie cache API). Surowe listy mogą
   * zawierać wpisy kilku pielgrzymek; ekrany czytają wyłącznie przez `contactsFor` / `documentsFor`.
   */
  const contacts = ref<Person[]>([])
  const documents = ref<PilgrimageDocument[]>([])
  const personalSavedAt = ref<string | null>(null)
  let loaded = false

  const persist = (): void => {
    try {
      storage()?.setItem(
        OFFLINE_STORAGE_KEY,
        JSON.stringify({
          songs: songs.value,
          prayers: prayers.value,
          lastSyncAt: lastSyncAt.value,
          contacts: contacts.value,
          documents: documents.value,
          personalSavedAt: personalSavedAt.value,
        }),
      )
    } catch {
      /* brak miejsca albo tryb prywatny - stan żyje tylko w pamięci */
    }
  }

  /** Migawki wczytujemy raz, przy pierwszym użyciu store. */
  const ensureLoaded = (): void => {
    if (loaded) return
    loaded = true
    const snapshot = readSnapshot()
    songs.value = snapshot.songs
    prayers.value = snapshot.prayers
    lastSyncAt.value = snapshot.lastSyncAt
    contacts.value = snapshot.contacts
    documents.value = snapshot.documents
    personalSavedAt.value = snapshot.personalSavedAt
  }
  ensureLoaded()

  const isSongPinned = (pilgrimage: string, slug: string): boolean =>
    entryKey(pilgrimage, slug) in songs.value

  /** Zapisuje pieśń w migawce; ponowne otwarcie odświeża `savedAt`, czyli miejsce w limicie. */
  const pinSong = (song: Song): void => {
    ensureLoaded()
    songs.value = capEntries({
      ...songs.value,
      [entryKey(song.pilgrimage, song.slug)]: { song: { ...song }, savedAt: new Date().toISOString() },
    })
    persist()
  }

  const unpinSong = (pilgrimage: string, slug: string): void => {
    ensureLoaded()
    const key = entryKey(pilgrimage, slug)
    if (!(key in songs.value)) return
    const next = { ...songs.value }
    delete next[key]
    songs.value = next
    persist()
  }

  const isPrayerPinned = (pilgrimage: string, slug: string): boolean =>
    entryKey(pilgrimage, slug) in prayers.value

  /** Zapisuje modlitwę w migawce; ponowne otwarcie odświeża `savedAt`, czyli miejsce w limicie. */
  const pinPrayer = (prayer: Prayer): void => {
    ensureLoaded()
    prayers.value = capEntries({
      ...prayers.value,
      [entryKey(prayer.pilgrimage, prayer.slug)]: {
        prayer: { ...prayer },
        savedAt: new Date().toISOString(),
      },
    })
    persist()
  }

  const unpinPrayer = (pilgrimage: string, slug: string): void => {
    ensureLoaded()
    const key = entryKey(pilgrimage, slug)
    if (!(key in prayers.value)) return
    const next = { ...prayers.value }
    delete next[key]
    prayers.value = next
    persist()
  }

  /** Znacznik ostatniego udanego grupowego zapisu danych pielgrzymki. */
  const setLastSyncAt = (iso: string): void => {
    ensureLoaded()
    lastSyncAt.value = iso
    persist()
  }

  /** Kontakty jednej pielgrzymki z migawki - kontakty obcych pielgrzymek są niewidoczne. */
  const contactsFor = (pilgrimageId: string): Person[] =>
    contacts.value.filter((person) => person.pilgrimage === pilgrimageId)

  /** Dokumenty jednej pielgrzymki z migawki - dokumenty obcych pielgrzymek są niewidoczne. */
  const documentsFor = (pilgrimageId: string): PilgrimageDocument[] =>
    documents.value.filter((doc) => doc.pilgrimage === pilgrimageId)

  /**
   * Zapisuje jawnie pobrane dane osobowe jednej pielgrzymki (kontakty, dokumenty) jako migawkę offline.
   * Zastępuje poprzednią migawkę i zostawia tylko wpisy tej pielgrzymki (ADR-0079 pkt 5). Osobowy
   * znacznik czasu jest niezależny od `lastSyncAt` (cache API treści).
   */
  const savePilgrimageData = (
    pilgrimageId: string,
    input: { contacts: Person[]; documents: PilgrimageDocument[] },
  ): void => {
    ensureLoaded()
    contacts.value = onlyPilgrimage(input.contacts, pilgrimageId)
    documents.value = onlyPilgrimage(input.documents, pilgrimageId)
    personalSavedAt.value = new Date().toISOString()
    persist()
  }

  /** Zastępuje kontakty migawką tej pielgrzymki; inne pielgrzymki znikają z urządzenia (także dokumenty). */
  const saveContacts = (pilgrimageId: string, items: Person[]): void => {
    ensureLoaded()
    contacts.value = onlyPilgrimage(items, pilgrimageId)
    documents.value = withoutOtherPilgrimage(documents.value, pilgrimageId)
    personalSavedAt.value = new Date().toISOString()
    persist()
  }

  /** Zastępuje dokumenty migawką tej pielgrzymki; inne pielgrzymki znikają z urządzenia (także kontakty). */
  const saveDocuments = (pilgrimageId: string, items: PilgrimageDocument[]): void => {
    ensureLoaded()
    documents.value = onlyPilgrimage(items, pilgrimageId)
    contacts.value = withoutOtherPilgrimage(contacts.value, pilgrimageId)
    personalSavedAt.value = new Date().toISOString()
    persist()
  }

  /** Czyści wyłącznie dane osobowe - przypięte pieśni i modlitwy zostają. */
  const clearPersonal = (): void => {
    ensureLoaded()
    contacts.value = []
    documents.value = []
    personalSavedAt.value = null
    persist()
  }

  /** Czyści wszystkie migawki i znacznik synchronizacji. */
  const clear = (): void => {
    songs.value = {}
    prayers.value = {}
    lastSyncAt.value = null
    contacts.value = []
    documents.value = []
    personalSavedAt.value = null
    persist()
  }

  const songCount = computed(() => Object.keys(songs.value).length)
  const prayerCount = computed(() => Object.keys(prayers.value).length)

  /** Przypięte pieśni alfabetycznie - stabilna kolejność na liście offline. */
  const savedSongs = computed<PinnedSong[]>(() =>
    Object.values(songs.value).sort((a, b) => a.song.title.localeCompare(b.song.title, 'pl')),
  )

  /** Przypięte modlitwy alfabetycznie - stabilna kolejność na liście offline. */
  const savedPrayers = computed<PinnedPrayer[]>(() =>
    Object.values(prayers.value).sort((a, b) => a.prayer.title.localeCompare(b.prayer.title, 'pl')),
  )

  /** Liczby zliczają wpisy ze wszystkich pielgrzymek w migawce; widok pielgrzymki liczy przez `contactsFor`. */
  const contactCount = computed(() => contacts.value.length)
  const documentCount = computed(() => documents.value.length)

  return {
    songs,
    prayers,
    lastSyncAt,
    contacts,
    documents,
    personalSavedAt,
    songCount,
    prayerCount,
    contactCount,
    documentCount,
    savedSongs,
    savedPrayers,
    isSongPinned,
    pinSong,
    unpinSong,
    isPrayerPinned,
    pinPrayer,
    unpinPrayer,
    contactsFor,
    documentsFor,
    savePilgrimageData,
    saveContacts,
    saveDocuments,
    clearPersonal,
    setLastSyncAt,
    clear,
  }
})
