/**
 * Narzędzia asystenta na danych już zsynchronizowanych w aplikacji (ADR-0072). Działają bez sieci:
 * punkty mapy, dzień planu i lista stron. Współrzędne zostają w urządzeniu; model dostaje nazwy i odległości.
 */
import { defineTool } from 'vue-llm'
import {
  parseNearbyArgs,
  parseOpenPageArgs,
  type MapPoint,
  type PilgrimageEvent,
  type PlanDay,
} from '@ordynariat/shared'
import { useLibraryStore } from '@/stores/library'

export const FIND_NEARBY_POINTS_TOOL = 'find_nearby_points'
export const TODAY_PLAN_TOOL = 'today_plan'
export const OPEN_PAGE_TOOL = 'open_page'

export interface Coordinates {
  lat: number
  lng: number
}

const EARTH_RADIUS_M = 6_371_000

/** Odległość po wielkim kole w metrach (wzór haversine). */
export function distanceMeters(a: Coordinates, b: Coordinates): number {
  const rad = (deg: number): number => (deg * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

export interface NearbyArgs {
  category?: string
  limit?: number
}

export type NearbyPointsOutput =
  { points: Array<{ name: string; category: string; distanceM: number }> } | { error: string }

const DEFAULT_LIMIT = 5
const MAX_LIMIT = 10

/** Wynik ustalenia pozycji: współrzędne albo powód, dla którego ich nie ma. */
export type PositionFix = Coordinates | 'denied' | 'unavailable'

/** Najbliższe opublikowane punkty od pozycji urządzenia. Współrzędnych nie zwraca (ADR-0072 pkt 1). */
export function nearbyPoints(
  points: readonly MapPoint[],
  position: PositionFix,
  args: NearbyArgs,
): NearbyPointsOutput {
  if (position === 'denied') return { error: 'Brak zgody na lokalizację.' }
  if (position === 'unavailable') return { error: 'Nie udało się ustalić pozycji.' }
  const published = points.filter((p) => p.isPublished)
  if (published.length === 0) return { error: 'Brak punktów na mapie.' }
  const wanted = args.category?.trim().toLowerCase()
  const requested =
    typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.floor(args.limit) : DEFAULT_LIMIT
  const limit = Math.min(MAX_LIMIT, Math.max(1, requested))
  const found = published
    .filter((p) => !wanted || (p.category ?? '').trim().toLowerCase() === wanted)
    .map((p) => ({ name: p.name, category: p.category ?? '', meters: distanceMeters(position, p) }))
    .sort((a, b) => a.meters - b.meters)
    .slice(0, limit)
    .map(({ name, category, meters }) => ({ name, category, distanceM: Math.round(meters / 10) * 10 }))
  return { points: found }
}

const OPEN_PAGES = new Map<string, string>([
  ['plan', '/plan'],
  ['mapa', '/mapa'],
  ['modlitwy', '/modlitwy'],
  ['spiewnik', '/spiewnik'],
  ['kontakt', '/kontakt'],
  ['aktualnosci', '/aktualnosci'],
  ['dokumenty', '/dokumenty'],
])

/** Ścieżki, które przycisk na karcie może otworzyć. Model nie podaje adresu spoza tej listy. */
export const OPEN_PAGE_PATHS: readonly string[] = [...OPEN_PAGES.values()]

/** Ścieżka z zamkniętej listy stron. Nawigację wykonuje przycisk na karcie, nie narzędzie (ADR-0072 pkt 1). */
export function openPagePath(page: string): { path: string } | { error: string } {
  const path = OPEN_PAGES.get(page)
  return path ? { path } : { error: 'Nieznana strona.' }
}

export type TodayPlanOutput =
  | { error: string }
  | {
      day: { title: string; dayNumber: number }
      nextEvent: { title: string; time: string; place?: string } | null
    }

/** Kalendarzowa data lokalna w postaci `YYYY-MM-DD`. */
const localDateKey = (date: Date): string => {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** PocketBase zwraca daty ze spacją zamiast `T`; obie postacie zamieniamy na milisekundy. */
const toMs = (value: string): number => Date.parse(value.replace(' ', 'T'))

const clock = (value: string): string => {
  const date = new Date(toMs(value))
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** Dzisiejszy dzień planu i najbliższe wydarzenie od `now` (ADR-0072 pkt 1). */
export function todayPlan(
  days: readonly PlanDay[],
  events: readonly PilgrimageEvent[],
  now: Date,
): TodayPlanOutput {
  const key = localDateKey(now)
  const day = days.find((d) => d.isPublished && d.date.slice(0, 10) === key)
  if (!day) return { error: 'Na dziś nie ma dnia w planie.' }
  const next = events
    .filter((e) => e.day === day.id && toMs(e.startsAt) >= now.getTime())
    .sort((a, b) => toMs(a.startsAt) - toMs(b.startsAt))[0]
  return {
    day: { title: day.title ?? '', dayNumber: day.dayNumber },
    nextEvent: next
      ? {
          title: next.title,
          time: clock(next.startsAt),
          ...(next.placeName ? { place: next.placeName } : {}),
        }
      : null,
  }
}

const POSITION_TTL_MS = 2 * 60_000
const PERMISSION_DENIED = 1 // `GeolocationPositionError.PERMISSION_DENIED`
let lastFix: { at: number; value: Coordinates } | null = null

/**
 * Pozycja urządzenia przez `navigator.geolocation`. Zgodę daje systemowy monit przeglądarki (ADR-0072 pkt 2).
 * Udana pozycja wisi w pamięci modułu 2 minuty; odmowa i inne błędy nie są zapamiętywane.
 */
export function devicePosition(): Promise<PositionFix> {
  if (lastFix && Date.now() - lastFix.at < POSITION_TTL_MS) return Promise.resolve(lastFix.value)
  if (typeof navigator === 'undefined' || !navigator.geolocation) return Promise.resolve('unavailable')
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const value = { lat: coords.latitude, lng: coords.longitude }
        lastFix = { at: Date.now(), value }
        resolve(value)
      },
      (error) => resolve(error.code === PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { timeout: 8000, maximumAge: 0 },
    )
  })
}

export const findNearbyPointsTool = defineTool<NearbyArgs, NearbyPointsOutput>({
  name: FIND_NEARBY_POINTS_TOOL,
  description:
    'Znajdź najbliższe punkty na mapie pielgrzymki od pozycji telefonu (np. sklepy, parking, sanktuarium). ' +
    'Zwraca nazwę, kategorię i odległość w metrach.',
  parameters: {
    type: 'object',
    properties: {
      category: {
        type: 'string',
        description: 'Kategoria punktu, np. sklepy. Pomiń, by szukać we wszystkich punktach.',
      },
      limit: { type: 'integer', description: 'Ile punktów zwrócić (1–10). Domyślnie 5.' },
    },
    additionalProperties: false,
  },
  execute: async (args: unknown) =>
    nearbyPoints(useLibraryStore().mapPoints, await devicePosition(), parseNearbyArgs(args)),
})

export const todayPlanTool = defineTool<Record<string, never>, TodayPlanOutput>({
  name: TODAY_PLAN_TOOL,
  description: 'Dzisiejszy dzień planu pielgrzymki i najbliższe wydarzenie. Bez argumentów.',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  execute: async () => {
    const library = useLibraryStore()
    return todayPlan(library.planDays, library.events, new Date())
  },
})

export const openPageTool = defineTool<{ page: string }, { path: string } | { error: string }>({
  name: OPEN_PAGE_TOOL,
  description:
    'Otwórz stronę aplikacji: plan, mapa, modlitwy, spiewnik, kontakt, aktualnosci lub dokumenty. ' +
    'Przejście wykonuje przycisk na karcie.',
  parameters: {
    type: 'object',
    properties: { page: { type: 'string', enum: [...OPEN_PAGES.keys()] } },
    required: ['page'],
    additionalProperties: false,
  },
  execute: async (args: unknown) => {
    const page = parseOpenPageArgs(args)
    return page === null ? { error: 'Nieznana strona.' } : openPagePath(page)
  },
})

/** Narzędzia lokalne asystenta (ADR-0072); w trybie lokalnym nie ma obok nich `web_search`. */
export const deviceTools = [findNearbyPointsTool, todayPlanTool, openPageTool]

/** Nazwy narzędzi na urządzeniu: czat po nich decyduje, czy pokazać kartę urządzenia. */
export const DEVICE_TOOL_NAMES: readonly string[] = [FIND_NEARBY_POINTS_TOOL, TODAY_PLAN_TOOL, OPEN_PAGE_TOOL]
