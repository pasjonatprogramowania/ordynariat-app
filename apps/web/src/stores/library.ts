/**
 * Treści wybranej pielgrzymki: plan, wydarzenia, pieśni, modlitwy, punkty mapy.
 *
 * Repozytoria zwracają dane z cache natychmiast i odświeżają je w tle
 * (stale-while-revalidate, ADR-0005 § 3), więc UI nigdy nie czeka na sieć.
 * Dane osobowe (ulubione, własne punkty) NIE przechodzą przez tę ścieżkę.
 *
 * Pieśni i modlitwy są wczytywane porcjami (paginacja + wyszukiwanie serwerowe),
 * bo śpiewnik ma tysiące pozycji — start aplikacji nie pobiera ich w całości.
 */
import { defineStore } from 'pinia'
import { normalizeSearchText } from '@ordynariat/shared'
import { computed, ref, shallowRef, watch } from 'vue'
import type {
  MapPoint,
  Paginated,
  PilgrimageEvent,
  PlanDay,
  Prayer,
  Result,
  SearchFields,
  Song,
} from '@ordynariat/shared'
import { useSessionStore } from './session'

export const normalizeSearch = normalizeSearchText

/** Sprawdza, czy fraza występuje w którymkolwiek z podanych fragmentów tekstu. */
const matchesQuery = (parts: (string | undefined)[], query: string): boolean => {
  const needle = normalizeSearch(query.trim())
  if (!needle) return true
  return parts.some((part) => part !== undefined && normalizeSearch(part).includes(needle))
}

/** Pola pieśni, po których liczy się trafność (tytuł i wersy). */
export const songSearchFields = (song: Song): SearchFields => ({
  title: song.title,
  lines: song.lines.map((line) => line.text),
})

/** Pola modlitwy, po których liczy się trafność (tytuł i wiersze treści). */
export const prayerSearchFields = (prayer: Prayer): SearchFields => ({
  title: prayer.title,
  lines: prayer.body.split(/\r?\n/),
})

/** Pieśni pasujące do frazy (tytuł, kategoria, tekst, tagi) i wszystkich wybranych tagów. */
export const filterSongs = (songs: Song[], query = '', tags: string[] = []): Song[] => {
  const selected = tags.map(normalizeSearch)
  return songs.filter(
    (song) =>
      matchesQuery(
        [song.title, song.category, ...(song.tags ?? []), ...song.lines.map((line) => line.text)],
        query,
      ) && selected.every((tag) => (song.tags ?? []).some((value) => normalizeSearch(value) === tag)),
  )
}

/** Najczęstsze tagi pieśni (domyślnie 12) - etykiety w oryginalnej pisowni. */
export const topSongTags = (songs: Song[], limit = 12): string[] => {
  const counts = new Map<string, { label: string; count: number }>()
  for (const song of songs) {
    for (const raw of song.tags ?? []) {
      const label = raw.trim()
      const key = normalizeSearch(label)
      if (!key) continue
      const entry = counts.get(key)
      if (entry) entry.count += 1
      else counts.set(key, { label, count: 1 })
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'pl'))
    .slice(0, limit)
    .map((entry) => entry.label)
}

/** Modlitwy pasujące do frazy (tytuł, podtytuł, treść, kategoria) i wybranych kategorii. */
export const filterPrayers = (prayers: Prayer[], query = '', categories: string[] = []): Prayer[] =>
  prayers.filter(
    (prayer) =>
      matchesQuery([prayer.title, prayer.subtitle, prayer.body, prayer.category], query) &&
      (!categories.length || categories.includes(prayer.category ?? '')),
  )

/** Kategorie modlitw w kolejności alfabetycznej, bez duplikatów. */
export const prayerCategoryList = (prayers: Prayer[]): string[] =>
  [
    ...new Set(prayers.map((prayer) => prayer.category).filter((value): value is string => Boolean(value))),
  ].sort((a, b) => a.localeCompare(b, 'pl'))

/** Rozmiar strony treści - 30 pozycji to kilka ekranów listy na telefonie. */
const CONTENT_PAGE_SIZE = 30
/** Publiczny śpiewnik/modlitwy: większa strona, bo rekordy powtarzają się między pielgrzymkami. */
const PUBLIC_PAGE_SIZE = 200
/**
 * Ile stron kandydatów wczytać przed rankingiem wyszukiwania (issue #361).
 * Trafienie w tytule na 5. stronie musi być na górze, więc ranking nie może
 * działać tylko na pierwszej porcji. Limit chroni przed setkami żądań przy
 * bardzo ogólnej frazie (20 × 200 = 4000 rekordów publicznie, 20 × 30 prywatnie).
 */
const MAX_SEARCH_PAGES = 20
/** Błąd, gdy repozytorium rzuci wyjątek zamiast zwrócić wynik (np. brak sieci). */
const LOAD_FAILED = 'Nie udało się wczytać listy. Spróbuj ponownie.'

interface PageOptions {
  page: number
  perPage: number
  search?: string
  sort?: string
  category?: string
  fresh?: boolean
}

type PageLoader<T> = (pilgrimageId: string, options: PageOptions) => Promise<Result<Paginated<T>>>

/**
 * Wspólny stan listy treści: wczytywanie kolejnych stron, wyszukiwanie serwerowe
 * i błąd ostatniego żądania. Błąd nie czyści już wczytanych pozycji — użytkownik
 * w terenie nie może stracić tego, co ma na ekranie.
 */
const createPagedContent = <T>(fetchPage: PageLoader<T>, dedupeKey?: string) => {
  /** `shallowRef`: lista jest podmieniana w całości, bez głębokiej reaktywności rekordów. */
  const items = shallowRef<T[]>([])
  const page = ref(0)
  const totalPages = ref(0)
  /** Trwa pojedyncze żądanie strony. */
  const fetching = ref(false)
  /** Trwa dociąganie kandydatów do rankingu — `loading` nie gaśnie między stronami. */
  const filling = ref(false)
  const loading = computed(() => fetching.value || filling.value)
  const error = ref<string | null>(null)
  const query = ref('')
  /** Fraza, dla której wczytano `items`. Zmienia się razem z nimi, więc ranking nigdy nie miesza starych wyników z nową frazą. */
  const itemsQuery = ref('')
  const sort = ref('')
  const category = ref('')
  let pilgrimageId = ''
  let requestId = 0
  let started = false
  /** Zmienia się przy każdym wczytaniu od nowa; dociąganie kandydatów sprawdza, czy wciąż jest aktualne. */
  let generation = 0

  const hasMore = computed(() => page.value < totalPages.value)

  /** Czeka, aż trwające żądanie listy się skończy (przez watch, bez odpytywania). */
  const whenIdle = (): Promise<void> =>
    new Promise((resolve) => {
      if (!fetching.value) {
        resolve()
        return
      }
      const stop = watch(fetching, (busy) => {
        if (busy) return
        stop()
        resolve()
      })
    })

  /**
   * Przy aktywnej frazie wczytuje wszystkie strony kandydatów, bo ranking musi
   * widzieć cały wynik. Czeka na trwające żądanie zamiast je pomijać, a przerywa,
   * gdy fraza się zmieniła, listę wczytano od nowa albo strony się skończyły.
   * Postęp liczy się po zmianie numeru strony, więc żądanie przerwane nie zjada limitu.
   */
  const loadAllCandidates = async (value: string): Promise<void> => {
    const run = generation
    filling.value = true
    try {
      while (page.value < MAX_SEARCH_PAGES) {
        await whenIdle()
        if (run !== generation || !hasMore.value || error.value || query.value.trim() !== value) return
        await load(pilgrimageId, { candidate: true })
      }
    } finally {
      if (run === generation) filling.value = false
    }
  }

  /**
   * Wczytuje następną stronę albo stronę pierwszą (`reset`). Wywołanie `reset`
   * trwa nawet w trakcie innego żądania — wynik starszego jest odrzucany.
   */
  const load = async (
    id: string,
    options: { reset?: boolean; fresh?: boolean; candidate?: boolean } = {},
  ): Promise<void> => {
    pilgrimageId = id
    started = true
    if (!options.reset && (fetching.value || (filling.value && !options.candidate))) return
    const search = query.value.trim()
    // Strona pierwsza zawsze zastępuje listę i dociąga kandydatów: także ponowienie
    // po nieudanej zmianie porządku/kategorii, gdy `page` zostało wyzerowane.
    const restart = options.reset || page.value === 0 || search !== itemsQuery.value
    if (!restart && page.value > 0 && !hasMore.value) return
    const nextPage = restart ? 1 : page.value + 1
    const current = ++requestId
    if (restart) generation += 1
    fetching.value = true
    // Z frazą `loading` trwa przez całe dociąganie kandydatów, bez mignięcia po stronie pierwszej.
    if (!options.candidate) filling.value = search !== ''
    error.value = null
    const order = sort.value.trim()
    const selectedCategory = category.value.trim()
    const result = await fetchPage(id, {
      page: nextPage,
      perPage: id === '' ? PUBLIC_PAGE_SIZE : CONTENT_PAGE_SIZE,
      ...(search ? { search } : {}),
      ...(order ? { sort: order } : {}),
      ...(selectedCategory ? { category: selectedCategory } : {}),
      ...(options.fresh ? { fresh: true } : {}),
    }).catch(() => null)
    if (current !== requestId) return
    fetching.value = false
    if (!result) {
      error.value = LOAD_FAILED
      filling.value = false
      return
    }
    if (!result.ok) {
      error.value = result.error.message
      filling.value = false
      return
    }
    const merge = (existing: T[], incoming: T[]): T[] => {
      if (!dedupeKey) return [...existing, ...incoming]
      const seen = new Set(existing.map((item) => String((item as Record<string, unknown>)[dedupeKey])))
      const unique = incoming.filter((item) => {
        const key = String((item as Record<string, unknown>)[dedupeKey])
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      return [...existing, ...unique]
    }
    items.value = restart ? merge([], result.data.items) : merge(items.value, result.data.items)
    if (restart) itemsQuery.value = search
    page.value = result.data.page
    totalPages.value = result.data.totalPages
    // Każde wejście do listy z aktywną frazą (wyszukiwanie, zmiana sortu, ponowne wejście
    // do widoku) dociąga kandydatów, zanim ranking dostanie pełny zbiór.
    // Ponowienie po błędzie dalszej strony też wznawia dociąganie (nie tylko jedną stronę).
    if (search && !options.candidate) await loadAllCandidates(search)
  }

  /** Nowa fraza = od nowa od strony pierwszej. */
  const search = async (value: string | null): Promise<void> => {
    query.value = value ?? ''
    if (!started) return
    await load(pilgrimageId, { reset: true })
  }

  /** Zmiana porządku unieważnia wczytane strony — lista rusza od nowa. */
  const setSort = async (value: string): Promise<void> => {
    if (value === sort.value) return
    sort.value = value
    if (!started) return
    items.value = []
    page.value = 0
    totalPages.value = 0
    await load(pilgrimageId, { reset: true })
  }

  /** Zmiana kategorii unieważnia wczytane strony - lista rusza od nowa. */
  const setCategory = async (value: string): Promise<void> => {
    if (value === category.value) return
    category.value = value
    if (!started) return
    items.value = []
    page.value = 0
    totalPages.value = 0
    await load(pilgrimageId, { reset: true })
  }

  return {
    items,
    page,
    totalPages,
    loading,
    error,
    query,
    itemsQuery,
    sort,
    category,
    hasMore,
    load,
    search,
    setSort,
    setCategory,
  }
}

export const useLibraryStore = defineStore('library', () => {
  const planDays = ref<PlanDay[]>([])
  const events = ref<PilgrimageEvent[]>([])
  const mapPoints = ref<MapPoint[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  /** Znacznik ostatniej udanej synchronizacji treści (UTC, P-07). */
  const lastUpdatedAt = ref<string | null>(null)
  /** Ostatni odczyt pochodzi z wygasłego cache - dane mogą być nieaktualne (PR-07). */
  const stale = ref(false)

  const songs = createPagedContent<Song>(async (pilgrimageId, options) => {
    const repos = await useSessionStore().loadRepos()
    return pilgrimageId ? repos.songs.page(pilgrimageId, options) : repos.songs.pagePublic(options)
  }, 'slug')

  const prayers = createPagedContent<Prayer>(async (pilgrimageId, options) => {
    const repos = await useSessionStore().loadRepos()
    return pilgrimageId ? repos.prayers.page(pilgrimageId, options) : repos.prayers.pagePublic(options)
  }, 'slug')

  const songCategories = ref<string[]>([])
  const prayerCategories = ref<string[]>([])

  const loadSongCategories = async (pilgrimageId: string): Promise<void> => {
    const repos = await useSessionStore().loadRepos()
    const result = pilgrimageId
      ? await repos.songs.categories(pilgrimageId)
      : await repos.songs.categoriesPublic()
    if (result.ok) songCategories.value = result.data
  }

  const loadPrayerCategories = async (pilgrimageId: string): Promise<void> => {
    const repos = await useSessionStore().loadRepos()
    const result = pilgrimageId
      ? await repos.prayers.categories(pilgrimageId)
      : await repos.prayers.categoriesPublic()
    if (result.ok) prayerCategories.value = result.data
  }

  /** Wydarzenia pogrupowane po dniu planu (klucz: id dnia). */
  const eventsByDay = computed(() => {
    const map = new Map<string, PilgrimageEvent[]>()
    for (const day of planDays.value) map.set(day.id, [])
    for (const event of events.value) {
      const bucket = map.get(event.day)
      if (bucket) bucket.push(event)
    }
    // Kolejność w planie uwzględnia sort_order z panelu organizatora, a w remisie chronologię.
    for (const bucket of map.values()) {
      bucket.sort(
        (a, b) =>
          (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER) ||
          a.startsAt.localeCompare(b.startsAt),
      )
    }
    return map
  })

  /**
   * Wczytuje treści pielgrzymki poza śpiewnikiem i modlitwami - równolegle,
   * bo każda kolekcja to osobne żądanie. Pieśni i modlitwy mają własne,
   * stronicowane `songs.load()` / `prayers.load()`, więc start ich nie pobiera.
   */
  const load = async (pilgrimageId: string, options: { fresh?: boolean } = {}): Promise<void> => {
    if (!pilgrimageId) return
    const session = useSessionStore()
    const repos = await session.loadRepos()
    loading.value = true
    const [days, evts, points] = options.fresh
      ? await Promise.all([
          repos.planDays.list(pilgrimageId, { fresh: true }),
          repos.events.list(pilgrimageId, { fresh: true }),
          repos.mapPoints.list(pilgrimageId, { fresh: true }),
        ])
      : await Promise.all([
          repos.planDays.list(pilgrimageId),
          repos.events.list(pilgrimageId),
          repos.mapPoints.list(pilgrimageId),
        ])
    loading.value = false

    const failed = [days, evts, points].find((result) => !result.ok)
    error.value = failed && !failed.ok ? failed.error.message : null
    stale.value = [days, evts, points].some((result) => result.ok && result.stale === true)

    if (days.ok) planDays.value = days.data
    if (evts.ok) events.value = evts.data
    if (points.ok) mapPoints.value = points.data
    if (!failed && !stale.value) lastUpdatedAt.value = new Date().toISOString()
  }

  const eventBySlug = (slug: string): PilgrimageEvent | null =>
    events.value.find((event) => event.slug === slug) ?? null

  return {
    planDays,
    events,
    songs,
    prayers,
    songCategories,
    prayerCategories,
    loadSongCategories,
    loadPrayerCategories,
    mapPoints,
    loading,
    error,
    lastUpdatedAt,
    stale,
    eventsByDay,
    load,
    eventBySlug,
  }
})
