/**
 * Stałe map OpenStreetMap i opcje geolokalizacji współdzielone między webem a panelem (ADR-0013).
 */
export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'

export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'

export const OSM_HOME_URL = 'https://www.openstreetmap.org/'

export const OSM_MAX_ZOOM = 19

/** Wspólne opcje geolokalizacji dla mapy i wyboru współrzędnych w terenie. */
export const MAP_GEOLOCATION_OPTIONS: PositionOptions = {
  enableHighAccuracy: false,
  timeout: 10_000,
  maximumAge: 60_000,
}
