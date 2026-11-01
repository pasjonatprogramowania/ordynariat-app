/**
 * Treści wybranej pielgrzymki: plan, wydarzenia, pieśni, modlitwy, punkty mapy.
 *
 * Repozytoria zwracają dane z cache natychmiast i odświeżają je w tle
 * (stale-while-revalidate, ADR-0005 § 3), więc UI nigdy nie czeka na sieć.
 * Dane osobowe (ulubione, własne punkty) NIE przechodzą przez tę ścieżkę.
 */
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { MapPoint, PilgrimageEvent, PlanDay, Prayer, Song } from '@ordynariat/shared'
import { useSessionStore } from './session'

/** Normalizuje tekst do wyszukiwania: wielkość liter i polskie znaki nie mają znaczenia. */
export const normalizeSearch = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')

/** Sprawdza, czy fraza występuje w którymkolwiek z podanych fragmentów tekstu. */
const matchesQuery = (parts: (string | undefined)[], query: string): boolean => {
  const needle = normalizeSearch(query.trim())
  if (!needle) return true
  return parts.some((part) => part !== undefined && normalizeSearch(part).includes(needle))
}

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

export const useLibraryStore = defineStore('library', () => {
  const planDays = ref<PlanDay[]>([])
  const events = ref<PilgrimageEvent[]>([])
  const songs = ref<Song[]>([])
  const prayers = ref<Prayer[]>([])
  const mapPoints = ref<MapPoint[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  /** Znacznik ostatniej udanej synchronizacji treści (UTC, P-07). */
  const lastUpdatedAt = ref<string | null>(null)

  /** Wydarzenia pogrupowane po dniu planu (klucz: id dnia). */
  const eventsByDay = computed(() => {
    const map = new Map<string, PilgrimageEvent[]>()
    for (const day of planDays.value) map.set(day.id, [])
    for (const event of events.value) {
      const bucket = map.get(event.day)
      if (bucket) bucket.push(event)
    }
    // Kolejność w planie musi być chronologiczna, niezależnie od kolejności z API.
    for (const bucket of map.values()) {
      bucket.sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    }
    return map
  })

  /** Wczytuje treści pielgrzymki - równolegle, bo każda kolekcja to osobne żądanie. */
  const load = async (pilgrimageId: string): Promise<void> => {
    if (!pilgrimageId) return
    const session = useSessionStore()
    const repos = await session.loadRepos()
    loading.value = true
    const [days, evts, sngs, prys, points] = await Promise.all([
      repos.planDays.list(pilgrimageId),
      repos.events.list(pilgrimageId),
      repos.songs.list(pilgrimageId),
      repos.prayers.list(pilgrimageId),
      repos.mapPoints.list(pilgrimageId),
    ])
    loading.value = false

    const failed = [days, evts, sngs, prys, points].find((result) => !result.ok)
    error.value = failed && !failed.ok ? failed.error.message : null

    if (days.ok) planDays.value = days.data
    if (evts.ok) events.value = evts.data
    if (sngs.ok) songs.value = sngs.data
    if (prys.ok) prayers.value = prys.data
    if (points.ok) mapPoints.value = points.data
    if (!failed) lastUpdatedAt.value = new Date().toISOString()
  }

  const songBySlug = (slug: string): Song | null => songs.value.find((song) => song.slug === slug) ?? null

  const prayerBySlug = (slug: string): Prayer | null =>
    prayers.value.find((prayer) => prayer.slug === slug) ?? null

  const eventBySlug = (slug: string): PilgrimageEvent | null =>
    events.value.find((event) => event.slug === slug) ?? null

  return {
    planDays,
    events,
    songs,
    prayers,
    mapPoints,
    loading,
    error,
    lastUpdatedAt,
    eventsByDay,
    load,
    songBySlug,
    prayerBySlug,
    eventBySlug,
  }
})
