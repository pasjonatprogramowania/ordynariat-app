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
