/**
 * Czyste helpery widoku punktów mapy - bez Vue, testowane w izolacji.
 */
import type { MapPoint, MapPointFormInput } from '@ordynariat/shared'

/** Kategorie z wymagania Z-12 (select w formularzu, filtr na liście). */
export const MAP_POINT_CATEGORIES = [
  'parking',
  'sklepy',
  'restauracja',
  'punkty',
  'atrakcje',
  'nocleg',
  'sanktuarium',
  'miasto',
  'start',
  'inne',
] as const

export type MapPointCategory = (typeof MAP_POINT_CATEGORIES)[number]

/** Klucz i18n etykiety kategorii (`mapPoints.categories.*`). */
export const mapPointCategoryKey = (category: string): string => `mapPoints.categories.${category}`

export interface MapPointFormData {
  name: string
  description: string
  category: string
  lat: string
  lng: string
  distanceKm: string
  isPublished: boolean
}

export const mapPointFormDefaults = (): MapPointFormData => ({
  name: '',
  description: '',
  category: '',
  lat: '',
  lng: '',
  distanceKm: '',
  isPublished: true,
})

export const mapPointToForm = (point: MapPoint): MapPointFormData => ({
  name: point.name,
  description: point.description ?? '',
  category: point.category ?? '',
  lat: String(point.lat),
  lng: String(point.lng),
  distanceKm: point.distanceKm !== undefined ? String(point.distanceKm) : '',
  isPublished: point.isPublished,
})

const isFiniteNumber = (value: string): boolean => value.trim() !== '' && Number.isFinite(Number(value))

/** Walidacja punktu mapy - mapa pole -> klucz i18n. Pusto = poprawny. */
export const validateMapPointForm = (form: MapPointFormData): Record<string, string> => {
  const errors: Record<string, string> = {}
  if (!form.name.trim()) errors.name = 'validation.name'
  if (!isFiniteNumber(form.lat)) errors.lat = 'validation.lat'
  if (!isFiniteNumber(form.lng)) errors.lng = 'validation.lng'
  if (form.distanceKm.trim() && !isFiniteNumber(form.distanceKm)) {
    errors.distanceKm = 'validation.required'
  }
  return errors
}

const emptyToUndefined = (value: string): string | undefined => {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/** Formularz -> dane dla `repos.mapPoints.create/update`. */
export const toMapPointPayload = (form: MapPointFormData, pilgrimageId: string): MapPointFormInput => ({
  pilgrimage: pilgrimageId,
  name: form.name.trim(),
  description: emptyToUndefined(form.description),
  category: emptyToUndefined(form.category),
  lat: Number(form.lat),
  lng: Number(form.lng),
  distanceKm: form.distanceKm.trim() ? Number(form.distanceKm) : undefined,
  isPublished: form.isPublished,
})

export interface MapPointFilter {
  category: string | null
  search: string
}

/** Filtrowanie po kategorii i nazwie (po stronie klienta, lista < 200 rekordów). */
export const filterMapPoints = (points: readonly MapPoint[], filter: MapPointFilter): MapPoint[] => {
  const search = filter.search.trim().toLowerCase()
  return points.filter((point) => {
    if (filter.category && point.category !== filter.category) return false
    if (search && !point.name.toLowerCase().includes(search)) return false
    return true
  })
}

/**
 * Współrzędne skopiowane z Google Maps: `lat, lng`, URL z `@lat,lng`
 * albo `!3dlat!4dlng`. Zwraca null dla tekstu bez pary liczb.
 */
export const parseGoogleCoordinates = (text: string): { lat: number; lng: number } | null => {
  const match = text.match(/(-?\d+(?:\.\d+)?)\s*[,;]\s*(-?\d+(?:\.\d+)?)/)
  if (!match) return null
  const lat = Number(match[1])
  const lng = Number(match[2])
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
  return { lat, lng }
}
