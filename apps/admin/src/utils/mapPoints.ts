/**
 * Mapa punktów (E3-10): ikony kategorii i klastrowanie w siatce ekranu.
 *
 * Logika niezależna od Leafleta - projekcję przekazuje widok, dzięki czemu
 * da się ją przetestować bez DOM i bez mapy.
 */
import { MAP_COLORS } from '@ordynariat/shared'

/**
 * Predefiniowane kategorie punktów (AGENTS.md § 14.6). Organizator może
 * wpisać własną - wtedy zapisywana jest jako zwykły string.
 */
export const MAP_POINT_CATEGORIES: Readonly<string[]> = [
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
]

/** Ikony MDI dla kategorii z AGENTS.md § 14.6. */
const CATEGORY_ICONS: Readonly<Record<string, string>> = {
  parking: 'mdi-parking',
  sklepy: 'mdi-cart-outline',
  restauracja: 'mdi-silverware-fork-knife',
  punkty: 'mdi-flag-outline',
  atrakcje: 'mdi-camera-outline',
  nocleg: 'mdi-bed-outline',
  sanktuarium: 'mdi-church',
  miasto: 'mdi-city-variant-outline',
  start: 'mdi-play-circle-outline',
  inne: 'mdi-map-marker',
  // Starsze wartości formularza (MapPointFormDialog) - nadal w danych.
  stop: 'mdi-flag-outline',
  water: 'mdi-water-outline',
  attraction: 'mdi-camera-outline',
  other: 'mdi-map-marker',
}

/** Nazwa klasy `mdi-*` dla kategorii; nieznana dostaje zwykłą pinezkę. */
export const categoryIcon = (category?: string): string => CATEGORY_ICONS[category ?? ''] ?? 'mdi-map-marker'

/** Wynik rozpoznania wartości pola „ikona” punktu. */
export type MarkerIcon = { kind: 'mdi'; name: string } | { kind: 'emoji'; text: string }

/**
 * Jedna reguła rozpoznawania ikony dla admina i webu: `mdi-*` to ikona
 * fontu/SVG MDI, każda inna niepusta wartość to emoji wpisane przez
 * organizatora, brak wartości to ikona kategorii (nieznana => pinezka).
 */
export const resolveMarkerIcon = (icon?: string, category?: string): MarkerIcon => {
  const value = (icon ?? '').trim()
  if (!value) return { kind: 'mdi', name: categoryIcon(category) }
  if (value.startsWith('mdi-')) return { kind: 'mdi', name: value }
  return { kind: 'emoji', text: value }
}

const escapeHtmlAttr = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * Wspólny HTML markera (wariant z fontem MDI - panel ładuje go globalnie
 * w main.ts). Web używa tej samej reguły `resolveMarkerIcon`, ale rysuje
 * `mdi-*` jako inline SVG (nie ładuje fontu).
 */
export const markerHtml = (icon?: string, category?: string): string => {
  const resolved = resolveMarkerIcon(icon, category)
  if (resolved.kind === 'mdi') {
    const name = escapeHtmlAttr(resolved.name)
    return `<i class="mdi ${name}" style="font-size:28px;color:${MAP_COLORS.ink};filter:drop-shadow(0 1px 1px ${MAP_COLORS.halo})"></i>`
  }
  return `<span style="font-size:26px;line-height:1">${escapeHtmlAttr(resolved.text)}</span>`
}

/** Odległość w km między dwoma punktami (haversine) - tylko do wyświetlania. */
export const haversineKm = (lat1: number, lng1: number, lat2: number, lng2: number): number => {
  const rad = (deg: number): number => (deg * Math.PI) / 180
  const earthKm = 6371
  const dLat = rad(lat2 - lat1)
  const dLng = rad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return 2 * earthKm * Math.asin(Math.sqrt(a))
}

export interface GeoPoint {
  lat: number
  lng: number
}

export interface PointCluster<T extends GeoPoint> extends GeoPoint {
  points: T[]
}

/**
 * Punkty w jednej komórce siatki `gridPx` zastępuje skupiskiem o środku
 * ciężkości. Komórki liczone w pikselach ekranu, więc przyciąganie działa
 * tak samo na każdym zoomie.
 */
export const clusterPoints = <T extends GeoPoint>(
  points: readonly T[],
  project: (lat: number, lng: number) => { x: number; y: number },
  gridPx: number,
): PointCluster<T>[] => {
  const cells = new Map<string, T[]>()
  for (const point of points) {
    const pixel = project(point.lat, point.lng)
    const key = `${Math.floor(pixel.x / gridPx)}:${Math.floor(pixel.y / gridPx)}`
    const cell = cells.get(key)
    if (cell) cell.push(point)
    else cells.set(key, [point])
  }
  return [...cells.values()].map((cell) => ({
    lat: cell.reduce((sum, point) => sum + point.lat, 0) / cell.length,
    lng: cell.reduce((sum, point) => sum + point.lng, 0) / cell.length,
    points: cell,
  }))
}
