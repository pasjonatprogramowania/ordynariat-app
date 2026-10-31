/**
 * Mapa punktów (E3-10): ikony kategorii i klastrowanie w siatce ekranu.
 *
 * Logika niezależna od Leafleta - projekcję przekazuje widok, dzięki czemu
 * da się ją przetestować bez DOM i bez mapy.
 */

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
