<script setup lang="ts">
/**
 * Mapa pielgrzymki - Leaflet + kafelki OpenStreetMap z atrybucją (ADR-0013).
 * Kafelki nie są cachowane (licencja OSM), współrzędne prywatnych punktów
 * nie opuszczają urządzenia poza żądaniem do API (ADR-0013 § 5).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'
import { notifyLater } from '@/app/notifyLater'
import type { MapRoute } from '@ordynariat/shared'
import {
  MAP_COLORS,
  MAP_GEOLOCATION_OPTIONS,
  matchesSearchText,
  normalizeSearchTerm,
  OSM_ATTRIBUTION,
  OSM_HOME_URL,
  OSM_MAX_ZOOM,
  OSM_TILE_URL,
} from '@ordynariat/shared'
import { mapPilgrimIcon } from '@/icon-set'
import { buildNavigationUrl, navigationTarget } from '@/utils/navigation'
import { scrollToElement } from '@/utils/scroll'
import { escapeHtml } from '@ordynariat/ui'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import { useUiStore } from '@/stores/ui'
import { useUserPointsStore } from '@/stores/userPoints'
import { useNetworkStatus } from '@/app/composables/useNetworkStatus'

const { t, te } = useI18n()
const library = useLibraryStore()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const userPoints = useUserPointsStore()
const { isOnline } = useNetworkStatus()

L.Icon.Default.mergeOptions({
  iconUrl: markerIcon,
  iconRetinaUrl: markerIcon2x,
  shadowUrl: markerShadow,
})

/** Ikony MDI jako inline SVG - aplikacja nie ładuje już fontu MDI (P-08). */
const CATEGORY_ICONS: Record<string, string> = {
  parking: 'mdi-parking',
  sklepy: 'mdi-cart-outline',
  restauracja: 'mdi-silverware-fork-knife',
  punkty: 'mdi-flag-outline',
  atrakcje: 'mdi-camera-outline',
  nocleg: 'mdi-bed-outline',
  sanktuarium: 'mdi-church',
  miasto: 'mdi-city-variant-outline',
  start: 'mdi-play-circle-outline',
}

/**
 * Ta sama reguła co w panelu (`resolveMarkerIcon`): `mdi-*` to ikona MDI,
 * reszta to emoji. Nieznany `mdi-*` (brak glifa w secie SVG) dostaje
 * domyślną pinezkę, a nie surowy tekst nazwy.
 */
const divIcon = (name: string, color: string, size = 28): L.DivIcon => {
  const trimmed = name.trim()
  const path =
    mapPilgrimIcon(trimmed)?.icon ??
    (trimmed.startsWith('mdi-') ? (mapPilgrimIcon('mdi-map-marker')?.icon ?? '') : '')
  const glyph = path
    ? `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="${color}" style="filter:drop-shadow(0 1px 1px ${MAP_COLORS.halo})"><path d="${path}"/></svg>`
    : `<span style="font-size:${size - 4}px;line-height:1">${escapeHtml(trimmed)}</span>`
  const touchSize = Math.max(44, size)
  const html = `<span style="display:flex;width:${touchSize}px;height:${touchSize}px;align-items:flex-end;justify-content:center">${glyph}</span>`
  return L.divIcon({
    className: '',
    html,
    iconSize: [touchSize, touchSize],
    iconAnchor: [touchSize / 2, touchSize],
    popupAnchor: [0, -size + 4],
  })
}

const categoryIcon = (category?: string, custom?: string): L.DivIcon =>
  divIcon(custom || CATEGORY_ICONS[category ?? ''] || 'mdi-map-marker', MAP_COLORS.ink)

const eventIcon = (): L.DivIcon => divIcon('mdi-cross', MAP_COLORS.accent)

const mapElement = ref<HTMLElement | null>(null)
const showRoutes = ref(true)
const showSaved = ref(true)
const hiddenCategories = ref<string[]>([])
const panelHidden = ref(false)
const mapHidden = ref(false)

let map: L.Map | null = null
/** Dopasowanie do punktów tylko raz - potem decyduje użytkownik. */
let fitted = false

/** Ostatni widok mapy per pielgrzymka (offline-first: wracamy tam, gdzie był użytkownik). */
const MAP_VIEW_STORAGE_KEY = 'ordynariat:map:view:v1'

interface SavedMapView {
  lat: number
  lng: number
  zoom: number
}

const isValidSavedView = (entry: unknown): entry is SavedMapView => {
  if (!entry || typeof entry !== 'object') return false
  const view = entry as Record<string, unknown>
  return (
    typeof view.lat === 'number' &&
    typeof view.lng === 'number' &&
    typeof view.zoom === 'number' &&
    Number.isFinite(view.lat) &&
    Number.isFinite(view.lng) &&
    Number.isFinite(view.zoom) &&
    view.lat >= -90 &&
    view.lat <= 90 &&
    view.lng >= -180 &&
    view.lng <= 180
  )
}

/** Zapisany widok dla pielgrzymki; null przy braku id, braku wpisu lub uszkodzonych danych. */
const readSavedView = (pilgrimageId: string | undefined): SavedMapView | null => {
  if (!pilgrimageId) return null
  try {
    const raw = localStorage.getItem(MAP_VIEW_STORAGE_KEY)
    if (!raw) return null
    const all = JSON.parse(raw) as Record<string, unknown>
    const entry = all[pilgrimageId]
    return isValidSavedView(entry) ? { lat: entry.lat, lng: entry.lng, zoom: entry.zoom } : null
  } catch {
    return null
  }
}

const saveView = (): void => {
  const id = pilgrimage.active?.id
  if (!map || !id) return
  try {
    const center = map.getCenter()
    const view: SavedMapView = { lat: center.lat, lng: center.lng, zoom: map.getZoom() }
    if (!isValidSavedView(view)) return
    let all: Record<string, SavedMapView> = {}
    try {
      const raw = localStorage.getItem(MAP_VIEW_STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, unknown>
        if (parsed && typeof parsed === 'object') {
          for (const [key, value] of Object.entries(parsed)) {
            if (isValidSavedView(value)) all[key] = { lat: value.lat, lng: value.lng, zoom: value.zoom }
          }
        }
      }
    } catch {
      all = {}
    }
    all[id] = view
    localStorage.setItem(MAP_VIEW_STORAGE_KEY, JSON.stringify(all))
  } catch {
    // Tryb prywatny / pełny storage - mapa działa dalej bez zapisu.
  }
}
const routeLayer = L.layerGroup()
const savedLayer = L.layerGroup()
const spiderLayer = L.layerGroup()
/** Linie tras - osobna warstwa, zawsze widoczna niezależnie od zakładki. */
const mapRoutesLayer = L.layerGroup()

const mapRoutes = ref<MapRoute[]>([])

/** Tylko opublikowane trasy przy opublikowanej pielgrzymce, zgodnie z kolejnością z panelu. */
const publishedRoutes = computed(() =>
  pilgrimage.active?.status === 'published'
    ? mapRoutes.value
        .filter((route) => route.isPublished)
        .sort(
          (a, b) =>
            (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER) ||
            a.name.localeCompare(b.name, 'pl'),
        )
    : [],
)

/** Trasy ładujemy bezpośrednio - store biblioteki nie zna kolekcji `map_routes`. */
const loadMapRoutes = async (): Promise<void> => {
  const id = pilgrimage.active?.id
  if (!session.isAuthenticated || !id) {
    mapRoutes.value = []
    return
  }
  try {
    const repos = await session.loadRepos()
    const repo = (repos as unknown as { mapRoutes?: { list: (pid: string) => Promise<unknown> } }).mapRoutes
    if (!repo) {
      mapRoutes.value = []
      return
    }
    const result = (await repo.list(id)) as
      { ok: true; data: MapRoute[] } | { ok: false; error: { message: string } }
    mapRoutes.value = result.ok ? result.data : []
  } catch {
    mapRoutes.value = []
  }
  drawMapRoutes()
}

/** Trasa to linia między punktami - nie duplikujemy punktów markerami. */
const drawMapRoutes = (): void => {
  if (!map) return
  mapRoutesLayer.clearLayers()
  const byId = new Map(library.mapPoints.map((point) => [point.id, point]))
  for (const route of publishedRoutes.value) {
    const from = byId.get(route.from)
    const to = byId.get(route.to)
    if (!from || !to) continue
    mapRoutesLayer.addLayer(
      L.polyline(
        [
          [from.lat, from.lng],
          [to.lat, to.lng],
        ],
        { color: MAP_COLORS.ink, weight: 3, opacity: 0.7 },
      ).bindPopup(buildPopupElement([route.name])),
    )
  }
}

/** Kategorie punktów z list organizatora (seed) - do filtrów na mapie. */
const categories = computed(() => {
  const counts = new Map<string, number>()
  for (const point of library.mapPoints) {
    const key = point.category || 'inne'
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return [...counts.entries()]
    .map(([key, count]) => ({
      key,
      count,
      label: te(`map.categories.${key}`) ? t(`map.categories.${key}`) : key,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'pl'))
})

const visiblePoints = computed(() =>
  library.mapPoints.filter((point) => !hiddenCategories.value.includes(point.category || 'inne')),
)

const activeFiltersCount = computed(
  () => hiddenCategories.value.length + (showRoutes.value ? 0 : 1) + (showSaved.value ? 0 : 1),
)

const listEntries = computed(() => {
  const entries: Array<{
    id: string
    name: string
    description?: string
    lat: number
    lng: number
    kind: 'event' | 'point' | 'user'
  }> = []
  if (showRoutes.value) {
    for (const event of library.events) {
      if (event.lat == null || event.lng == null) continue
      entries.push({
        id: `event-${event.id}`,
        name: event.title,
        description: event.placeName ?? '',
        lat: event.lat,
        lng: event.lng,
        kind: 'event',
      })
    }
  }
  if (showSaved.value) {
    for (const point of visiblePoints.value) {
      entries.push({
        id: `point-${point.id}`,
        name: point.name,
        description: point.description ?? '',
        lat: point.lat,
        lng: point.lng,
        kind: 'point',
      })
    }
    for (const point of userPoints.points) {
      entries.push({
        id: `user-${point.id}`,
        name: point.name,
        description: point.note ?? '',
        lat: point.lat,
        lng: point.lng,
        kind: 'user',
      })
    }
  }
  return entries
})

/** Fraza z pola wyszukiwarki; „wyczyść" (null) znaczy puste pole (#569). */
const searchQuery = ref('')
const onSearchInput = (value: string | number | null): void => {
  searchQuery.value = value === null ? '' : String(value)
}

/** Lista punktów po frazie - nazwa i opis, bez wielkości liter i diakrytyków. */
const filteredEntries = computed(() => {
  if (!normalizeSearchTerm(searchQuery.value)) return listEntries.value
  return listEntries.value.filter((entry) =>
    matchesSearchText([entry.name, entry.description ?? ''], searchQuery.value),
  )
})

const toggleCategory = (key: string): void => {
  hiddenCategories.value = hiddenCategories.value.includes(key)
    ? hiddenCategories.value.filter((item) => item !== key)
    : [...hiddenCategories.value, key]
  draw()
}

const fitPoints = (points: { lat: number; lng: number }[]): void => {
  if (!map || !points.length) return
  map.fitBounds(L.latLngBounds(points.map((point) => [point.lat, point.lng] as [number, number])), {
    padding: [24, 24],
    maxZoom: 15,
  })
}

const ui = useUiStore()

/** Jedno przeliczenie po animacji wysokości; szybkie zmiany nie mnożą timerów. */
let invalidateTimer: number | null = null
const scheduleInvalidate = (): void => {
  if (invalidateTimer !== null) window.clearTimeout(invalidateTimer)
  invalidateTimer = window.setTimeout(() => {
    invalidateTimer = null
    map?.invalidateSize()
  }, 320)
}

/** Zwijanie panelu pod mapą - CSS transition + przeliczenie rozmiaru Leafleta. */
const togglePanel = (): void => {
  panelHidden.value = !panelHidden.value
  // Nigdy oba panele naraz - ukrycie listy przy ukrytej mapie przywraca mapę (#569).
  if (panelHidden.value) mapHidden.value = false
  scheduleInvalidate()
}

/** Ukrycie mapy zostawia pasek narzędzi; lista zajmuje wtedy całą wysokość (#569). */
const toggleMap = (): void => {
  mapHidden.value = !mapHidden.value
  if (mapHidden.value) panelHidden.value = false
  scheduleInvalidate()
}

/** Akcja wymagająca mapy (lokalizacja, „Pokaż na mapie") odsłania ją, gdy ukryta. */
const revealMap = (): void => {
  if (!mapHidden.value) return
  mapHidden.value = false
  scheduleInvalidate()
}

/** Zmiana wysokości z Ustawień - Leaflet przelicza rozmiar po zakończeniu animacji (#366). */
watch(() => ui.mapHeight, scheduleInvalidate)

/** Ponowienie pobrania punktów po błędzie (baner w liście). */
const retryLoad = (): void => {
  const id = pilgrimage.active?.id
  if (id) void library.load(id, { fresh: true })
}

/** „Nawiguj" otwiera natywną aplikację map (Apple Maps / geo: / Google fallback). */
const navUrl = (lat: number, lng: number, label?: string): string => buildNavigationUrl(lat, lng, { label })

/** Bezpieczny popup Leafleta przez węzły DOM (`textContent`, bez składania HTML). */
const buildPopupElement = (
  titles: readonly string[],
  subtitle?: string,
  nav?: { lat: number; lng: number; label: string; text: string },
): HTMLElement => {
  const root = document.createElement('div')
  const strong = document.createElement('strong')
  titles.forEach((line, index) => {
    if (index > 0) strong.appendChild(document.createElement('br'))
    strong.appendChild(document.createTextNode(line))
  })
  root.appendChild(strong)
  if (subtitle) {
    root.appendChild(document.createElement('br'))
    root.appendChild(document.createTextNode(subtitle))
  }
  if (nav) {
    root.appendChild(document.createElement('br'))
    const url = navUrl(nav.lat, nav.lng, nav.label)
    const link = document.createElement('a')
    link.href = url
    if (navigationTarget(url) === '_blank') {
      link.target = '_blank'
      link.rel = 'noopener'
    }
    link.textContent = nav.text
    root.appendChild(link)
  }
  return root
}

/** Od tego zoomu pokazujemy pojedyncze ikony zamiast numerów skupisk. */
const CLUSTER_MAX_ZOOM = 15
/** Siatka na ekranie: punkty bliżej niż tyle pikseli dostają wspólny numer. */
const CLUSTER_GRID_PX = 44

const clusterIcon = (count: number): L.DivIcon =>
  L.divIcon({
    className: '',
    html: `<span style="display:flex;width:44px;height:44px;align-items:center;justify-content:center"><span style="display:flex;width:34px;height:34px;border-radius:50%;background:${MAP_COLORS.ink};color:${MAP_COLORS.halo};align-items:center;justify-content:center;font:600 14px/1 Poppins,sans-serif;border:2px solid ${MAP_COLORS.halo};box-shadow:0 1px 3px rgba(0,0,0,.4)">${count}</span></span>`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  })

interface MapMarker {
  lat: number
  lng: number
  icon: L.DivIcon
  popup: HTMLElement
  /** Nazwa dostępna dla czytników ekranu (Leaflet daje markerom rolę `button`). */
  title: string
}

/** Punkty w jednym miejscu zastępuje numerem; ikony wracają po przybliżeniu. */
const addClusteredMarkers = (layer: L.LayerGroup, markers: MapMarker[]): void => {
  if (!map) return
  const zoom = map.getZoom()
  if (zoom >= CLUSTER_MAX_ZOOM) {
    for (const marker of markers) {
      layer.addLayer(
        L.marker([marker.lat, marker.lng], { icon: marker.icon, title: marker.title }).bindPopup(
          marker.popup,
        ),
      )
    }
    return
  }
  const cells = new Map<string, MapMarker[]>()
  for (const marker of markers) {
    const point = map.project([marker.lat, marker.lng], zoom)
    const key = `${Math.floor(point.x / CLUSTER_GRID_PX)}:${Math.floor(point.y / CLUSTER_GRID_PX)}`
    const cell = cells.get(key)
    if (cell) cell.push(marker)
    else cells.set(key, [marker])
  }
  for (const cell of cells.values()) {
    if (cell.length === 1) {
      const marker = cell[0]
      if (!marker) continue
      layer.addLayer(
        L.marker([marker.lat, marker.lng], { icon: marker.icon, title: marker.title }).bindPopup(
          marker.popup,
        ),
      )
      continue
    }
    const lat = cell.reduce((sum, item) => sum + item.lat, 0) / cell.length
    const lng = cell.reduce((sum, item) => sum + item.lng, 0) / cell.length
    const cluster = L.marker([lat, lng], {
      icon: clusterIcon(cell.length),
      title: t('map.cluster', { count: cell.length }),
    })
    cluster.on('click', () => spiderfy(cell, lat, lng))
    layer.addLayer(cluster)
  }
}

/** Rozłożenie skupiska wachlarzem, gdy kilka punktów leży w jednym miejscu. */
const spiderfy = (cell: MapMarker[], lat: number, lng: number): void => {
  if (!map) return
  spiderLayer.clearLayers()
  const zoom = map.getZoom()
  const center = map.project([lat, lng], zoom)
  const radius = 46
  cell.forEach((marker, index) => {
    const angle = (2 * Math.PI * index) / cell.length - Math.PI / 2
    const position = L.point(center.x + radius * Math.cos(angle), center.y + radius * Math.sin(angle))
    const latlng = map!.unproject(position, zoom)
    spiderLayer.addLayer(
      L.marker([latlng.lat, latlng.lng], { icon: marker.icon, title: marker.title }).bindPopup(marker.popup),
    )
    spiderLayer.addLayer(
      L.polyline(
        [
          [lat, lng],
          [latlng.lat, latlng.lng],
        ],
        { color: MAP_COLORS.accent, weight: 1, opacity: 0.7 },
      ),
    )
  })
}

const draw = (): void => {
  if (!map) return
  routeLayer.clearLayers()
  savedLayer.clearLayers()
  spiderLayer.clearLayers()

  const events = library.events.filter((event) => event.lat != null && event.lng != null)
  // Jedno miejsce = jedna pinezka, nawet gdy odbywa się tam kilka wydarzeń.
  const eventsByPlace = new Map<string, typeof events>()
  for (const event of events) {
    const key = `${(event.lat as number).toFixed(4)},${(event.lng as number).toFixed(4)}`
    const group = eventsByPlace.get(key)
    if (group) group.push(event)
    else eventsByPlace.set(key, [event])
  }
  addClusteredMarkers(
    routeLayer,
    [...eventsByPlace.values()].map((group) => {
      const first = group[0] as (typeof events)[number]
      const titles = group.map((event) => event.title)
      return {
        lat: first.lat as number,
        lng: first.lng as number,
        icon: eventIcon(),
        title: titles.join(', '),
        popup: buildPopupElement(titles, first.placeName ?? undefined, {
          lat: first.lat as number,
          lng: first.lng as number,
          label: first.placeName ?? '',
          text: t('plan.navigate'),
        }),
      }
    }),
  )
  if (eventsByPlace.size > 1) {
    const routePoints = [...events]
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((e) => [e.lat as number, e.lng as number] as [number, number])
    routeLayer.addLayer(
      L.polyline(routePoints, {
        color: MAP_COLORS.ink,
        weight: 3,
        opacity: 0.7,
      }),
    )
  }

  addClusteredMarkers(savedLayer, [
    ...visiblePoints.value.map((point) => ({
      lat: point.lat,
      lng: point.lng,
      icon: categoryIcon(point.category, point.icon),
      title: point.name,
      popup: buildPopupElement([point.name], point.description ?? undefined, {
        lat: point.lat,
        lng: point.lng,
        label: point.name,
        text: t('plan.navigate'),
      }),
    })),
    ...userPoints.points.map((point) => ({
      lat: point.lat,
      lng: point.lng,
      icon: divIcon('mdi-bookmark', MAP_COLORS.warning),
      title: point.name,
      popup: buildPopupElement([point.name], point.note ?? undefined, {
        lat: point.lat,
        lng: point.lng,
        label: point.name,
        text: t('plan.navigate'),
      }),
    })),
  ])

  map.removeLayer(routeLayer)
  map.removeLayer(savedLayer)
  if (showRoutes.value) map.addLayer(routeLayer)
  if (showSaved.value) map.addLayer(savedLayer)
  drawMapRoutes()
  if (showRoutes.value) mapRoutesLayer.addTo(map)
  else map.removeLayer(mapRoutesLayer)
}

/** Bieżąca lokalizacja użytkownika - tylko do liczenia dystansu na ekranie. */
const userLocation = ref<{ lat: number; lng: number } | null>(null)

/** Odległość w km (haversine) - liczymy lokalnie, bez zapisu do bazy. */
const haversineKm = (lat1: number, lng1: number, lat2: number, lng2: number): number => {
  const rad = (deg: number): number => (deg * Math.PI) / 180
  const dLat = rad(lat2 - lat1)
  const dLng = rad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return 2 * 6371 * Math.asin(Math.sqrt(a))
}

/** Etykieta dystansu punktu - tylko gdy znamy lokalizację użytkownika. */
const distanceLabel = (point: { lat: number; lng: number }): string | null => {
  if (!userLocation.value) return null
  return `${haversineKm(userLocation.value.lat, userLocation.value.lng, point.lat, point.lng).toLocaleString('pl-PL', { maximumFractionDigits: 1 })} km`
}

const locate = (): void => {
  revealMap()
  if (!map || !navigator.geolocation) {
    notifyLater({ type: 'warning', message: t('map.locationError') })
    return
  }
  const currentMap = map
  navigator.geolocation.getCurrentPosition(
    (position) => {
      userLocation.value = { lat: position.coords.latitude, lng: position.coords.longitude }
      const here: [number, number] = [position.coords.latitude, position.coords.longitude]
      L.circleMarker(here, { radius: 8, color: MAP_COLORS.ink })
        .addTo(currentMap)
        .bindPopup(t('map.myLocation'))
        .openPopup()
      currentMap.setView(here, 13)
    },
    (error) => {
      notifyLater({
        type: 'warning',
        message: error.code === error.PERMISSION_DENIED ? t('map.locationDenied') : t('map.locationError'),
      })
    },
    // Wspólne opcje geolokalizacji dla mapy i formularzy w terenie (#495).
    MAP_GEOLOCATION_OPTIONS,
  )
}

/** Klik na liście pod mapą: wyśrodkuj punkt na mapie i przewiń do niej helperem
 * (AppShell ma własny kontener scrolla; natywny smooth jest nierówny w WebView). */
const focusPoint = (point: { lat: number; lng: number }): void => {
  revealMap()
  map?.setView([point.lat, point.lng], 15)
  // Po odsłonięciu mapa wraca do układu o jeden takt później.
  void nextTick(() => {
    if (mapElement.value) scrollToElement(mapElement.value)
  })
}

const loadUserPoints = (): void => {
  const id = pilgrimage.active?.id
  if (session.isAuthenticated && id) void userPoints.load(id)
}

/** Inicjalizacja Leafleta - dokładnie raz; ponowne wejście po sesji jest no-op. */
const initMap = (): void => {
  if (map || !session.isAuthenticated || !mapElement.value) return
  map = L.map(mapElement.value, { zoomControl: false }).setView([52.2, 21.1], 10)
  L.control.zoom({ position: 'topright' }).addTo(map)
  L.tileLayer(OSM_TILE_URL, {
    maxZoom: OSM_MAX_ZOOM,
    attribution: OSM_ATTRIBUTION,
  }).addTo(map)
  spiderLayer.addTo(map)
  mapRoutesLayer.addTo(map)
  void loadMapRoutes()
  map.on('zoomend', draw)
  map.on('moveend', saveView)
  map.on('zoomend', saveView)
  map.on('click', () => spiderLayer.clearLayers())
  draw()
  loadUserPoints()
  // Zapisany widok tej pielgrzymki wygrywa z auto-dopasowaniem.
  const saved = readSavedView(pilgrimage.active?.id)
  if (saved) {
    fitted = true
    map.setView([saved.lat, saved.lng], saved.zoom)
  } else if (visiblePoints.value.length) {
    fitted = true
    fitPoints(visiblePoints.value)
  }
}

onMounted(initMap)

// Sesja może pojawić się po montowaniu (odtworzenie po reloadzie/deep-linku).
// Wtedy <template v-else> dopiero tworzy kontener mapy - czekamy na DOM.
watch(
  () => session.isAuthenticated,
  async (authenticated) => {
    if (authenticated) {
      await nextTick()
      initMap()
      return
    }
    map?.remove()
    map = null
  },
)

watch([showRoutes, showSaved], () => draw())
watch(
  () => userPoints.points,
  () => draw(),
  { deep: true },
)
watch(
  () => pilgrimage.active?.id,
  (id) => {
    if (!map || !id) return
    loadUserPoints()
    void loadMapRoutes()
    const saved = readSavedView(id)
    if (saved) {
      fitted = true
      map.setView([saved.lat, saved.lng], saved.zoom)
    } else {
      // Nowa pielgrzymka bez zapisanego widoku - wróć do auto-dopasowania.
      fitted = false
      if (visiblePoints.value.length) {
        fitted = true
        fitPoints(visiblePoints.value)
      }
    }
    draw()
  },
)
watch(visiblePoints, (points) => {
  draw()
  // Dane ładują się asynchronicznie - dopasuj mapę, gdy punkty pojawią się
  // po raz pierwszy (inaczej start pokazuje cały świat).
  if (!fitted && points.length) {
    fitted = true
    fitPoints(points)
  }
})
onBeforeUnmount(() => {
  if (invalidateTimer !== null) window.clearTimeout(invalidateTimer)
  map?.remove()
})
</script>

<template>
  <div class="q-layout-padding map-page" :class="{ 'map-page--map-only': panelHidden }">
    <EmptyState
      v-if="!session.isAuthenticated"
      icon="mdi-account-lock-outline"
      :title="t('map.loginRequired')"
      :action-label="t('account.loginCta')"
      @action="$router.push({ name: 'logowanie' })"
    />

    <template v-else>
      <div
        class="map-pane"
        :class="{ 'map-pane--full': panelHidden, 'map-pane--map-hidden': mapHidden }"
        :style="{ '--map-height': ui.mapHeight }"
      >
        <div v-show="!mapHidden" ref="mapElement" class="map-canvas" data-testid="map-canvas" />

        <q-banner v-if="!isOnline && !mapHidden" dense class="map-offline bg-warning" role="status">
          <template #avatar>
            <q-icon name="mdi-wifi-off" />
          </template>
          {{ t('map.offlineHint') }}
          <a
            :href="OSM_HOME_URL"
            target="_blank"
            rel="noopener"
            class="text-weight-medium q-ml-xs"
            data-testid="map-offline-osm-link"
          >
            OpenStreetMap
          </a>
        </q-banner>

        <div class="map-toolbar">
          <q-btn
            outline
            color="primary"
            no-caps
            class="q-btn--action"
            :icon="panelHidden ? 'mdi-chevron-down' : 'mdi-chevron-up'"
            :label="panelHidden ? t('map.showPanel') : t('map.hidePanel')"
            data-testid="map-toggle-panel"
            @click="togglePanel"
          />
          <q-btn
            round
            outline
            color="primary"
            :icon="mapHidden ? 'mdi-eye-outline' : 'mdi-eye-off-outline'"
            class="map-toolbar__icon"
            :aria-label="mapHidden ? t('map.showMap') : t('map.hideMap')"
            data-testid="map-toggle-map"
            @click="toggleMap"
          />
          <div class="map-toolbar__actions">
            <q-btn
              round
              outline
              color="primary"
              icon="mdi-bookmark-outline"
              class="map-toolbar__icon"
              :aria-label="t('map.savedPoints')"
              :to="{ name: 'mapa-punkty' }"
              data-testid="map-saved-points-btn"
            />
            <q-btn
              round
              outline
              color="primary"
              icon="mdi-crosshairs-gps"
              class="map-toolbar__icon"
              :aria-label="t('map.locationShort')"
              @click="locate"
            />
            <q-btn
              round
              outline
              color="primary"
              icon="mdi-filter-variant"
              class="map-toolbar__icon map-filter-btn"
              :aria-label="
                activeFiltersCount ? t('map.filtersActive', { count: activeFiltersCount }) : t('map.filters')
              "
              data-testid="map-filters-btn"
            >
              <span v-if="activeFiltersCount" class="map-filter-dot" aria-hidden="true" />
              <q-menu anchor="top right" self="bottom right" :offset="[0, 8]">
                <div class="map-filter-menu" role="group" :aria-label="t('map.filters')">
                  <label class="map-filter-item">
                    <input
                      v-model="showRoutes"
                      type="checkbox"
                      data-testid="map-filter-route"
                      @change="draw"
                    />
                    <span>{{ t('map.route') }}</span>
                  </label>
                  <label class="map-filter-item">
                    <input
                      v-model="showSaved"
                      type="checkbox"
                      data-testid="map-filter-saved"
                      @change="draw"
                    />
                    <span>{{
                      t('map.saved', { count: library.mapPoints.length + userPoints.points.length })
                    }}</span>
                  </label>
                  <div class="map-filter-sub">{{ t('map.other', 'Inne') }}</div>
                  <label
                    v-for="category in categories"
                    :key="category.key"
                    class="map-filter-item"
                    :class="{ 'map-filter-item--disabled': !showSaved }"
                  >
                    <input
                      type="checkbox"
                      :checked="!hiddenCategories.includes(category.key)"
                      :disabled="!showSaved"
                      @change="toggleCategory(category.key)"
                    />
                    <span>{{ category.label }} {{ category.count }}</span>
                  </label>
                </div>
              </q-menu>
            </q-btn>
          </div>
        </div>
      </div>

      <div v-if="!panelHidden" class="map-list" data-testid="map-list">
        <q-input
          :model-value="searchQuery"
          :label="t('map.searchPoints')"
          outlined
          clearable
          clear-icon="mdi-close"
          class="map-search"
          data-testid="map-search"
          @update:model-value="onSearchInput"
        >
          <template #prepend><q-icon name="mdi-magnify" /></template>
        </q-input>
        <h2 class="text-subtitle1 q-mb-sm q-mt-none">{{ t('map.pointsOnMap', 'Punkty na mapie') }}</h2>
        <div class="map-list-scroll" data-testid="map-list-scroll">
          <q-banner
            v-if="library.error && pilgrimage.active?.id"
            dense
            class="bg-warning q-mb-sm"
            role="alert"
            data-testid="map-list-error"
          >
            {{ t('map.loadError') }}
            <template #action>
              <q-btn
                flat
                no-caps
                :label="t('common.retry')"
                data-testid="map-list-retry"
                @click="retryLoad"
              />
            </template>
          </q-banner>

          <ListSkeleton
            v-if="library.loading && !listEntries.length && !library.error"
            :rows="3"
            data-testid="map-list-loading"
          />

          <EmptyState
            v-else-if="!pilgrimage.active?.id"
            icon="mdi-map-marker-off-outline"
            :title="t('map.noPilgrimageTitle')"
            :description="t('map.noPilgrimageHint')"
            :action-label="t('nav.signup')"
            @action="$router.push({ name: 'zapis' })"
          />

          <EmptyState
            v-else-if="!listEntries.length && !library.error"
            icon="mdi-map-marker-off-outline"
            :title="t('map.noPointsTitle')"
            :description="t('map.noPointsHint')"
            :action-label="t('common.retry')"
            @action="retryLoad"
          />

          <EmptyState
            v-else-if="listEntries.length && !filteredEntries.length"
            icon="mdi-magnify-close"
            :title="t('map.noSearchResultsTitle')"
            :description="t('map.noSearchResultsHint')"
          />

          <q-list v-if="filteredEntries.length" bordered separator role="none">
            <q-item v-for="entry in filteredEntries" :key="entry.id">
              <q-item-section avatar>
                <q-icon
                  :name="
                    entry.kind === 'event'
                      ? 'mdi-calendar-month'
                      : entry.kind === 'user'
                        ? 'mdi-bookmark'
                        : 'mdi-map-marker'
                  "
                  color="primary"
                />
              </q-item-section>
              <q-item-section>
                <q-item-label>{{ entry.name }}</q-item-label>
                <q-item-label caption>{{ entry.description }}</q-item-label>
              </q-item-section>
              <q-item-section side>
                <div class="row items-center q-gutter-xs">
                  <q-chip v-if="distanceLabel(entry)" size="md" outline>
                    {{ distanceLabel(entry) }}
                  </q-chip>
                  <q-btn
                    flat
                    round
                    icon="mdi-navigation"
                    class="map-list-action"
                    :href="navUrl(entry.lat, entry.lng, entry.name)"
                    :target="navigationTarget(navUrl(entry.lat, entry.lng, entry.name))"
                    rel="noopener"
                    :aria-label="t('plan.navigate')"
                  />
                  <q-btn
                    flat
                    round
                    icon="mdi-chevron-right"
                    class="map-list-action"
                    data-testid="map-show-point"
                    :aria-label="t('map.showOnMap')"
                    @click="focusPoint(entry)"
                  />
                </div>
              </q-item-section>
            </q-item>
          </q-list>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
/*
 * Strona mapy mieści się dokładnie między nagłówkiem i stopką AppShell.
 * `--app-chrome-height` = 51 px nagłówka + 57 px stopki (QToolbar + border).
 */
.map-page {
  --map-list-min: 132px;
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

/* Niższe ekrany: lista nadal musi pokazać nagłówek i większość wiersza. */
@media (max-height: 700px) {
  .map-page {
    --map-list-min: 120px;
  }
}
@media (max-height: 520px) {
  .map-page {
    --map-list-min: 96px;
  }
}

.map-pane {
  position: relative;
  flex: none;
  height: min(calc(var(--map-height) * 1vh), calc(100% - var(--map-list-min)));
  height: min(calc(var(--map-height) * 1dvh), calc(100% - var(--map-list-min)));
  min-height: 140px;
  transition: height 0.3s ease;
}

.map-pane--full,
.map-page--map-only .map-pane {
  height: 100%;
  min-height: 0;
}

/* Mapa ukryta (#569): zostaje sam pasek narzędzi, lista przejmuje resztę wysokości. */
.map-pane--map-hidden {
  height: auto;
  min-height: 0;
  padding: 8px;
}

.map-pane--map-hidden .map-toolbar {
  position: static;
}

/* Zaokrąglone rogi jak w panelu admina (MapPointsView `.map-canvas`).
   `z-index: 0` tworzy kontekst warstw, żeby panele Leafleta (z-index 400+)
   nie przykrywały paska akcji mapy (z-index 10). */
.map-canvas {
  position: relative;
  z-index: 0;
  width: 100%;
  height: 100%;
  border-radius: 12px;
}

/* Dotyk: kontrolki zoomu Leafleta min. 44x44 px (AGENTS.md). */
:deep(.leaflet-control-zoom a) {
  width: 44px;
  height: 44px;
  line-height: 44px;
  font-size: var(--fs-lg);
}

/* Atrybucja OSM nie chowa się pod paskiem akcji mapy. */
:deep(.leaflet-bottom.leaflet-right) {
  bottom: 56px;
}

.map-toolbar {
  position: absolute;
  right: 8px;
  bottom: 8px;
  left: 8px;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px;
  border-radius: 12px;
  background: var(--q-surface);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.14);
}

.map-toolbar__actions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.map-toolbar__icon,
.map-list-action {
  min-width: 44px;
  min-height: 44px;
}

.map-filter-btn {
  position: relative;
}

.map-filter-dot {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--q-primary);
}

.map-offline {
  position: absolute;
  top: 8px;
  right: 8px;
  left: 8px;
  z-index: 10;
}

/* Link dziedziczy kolor tekstu banera (biały w jasnym, ciemny w ciemnym motywie). */
.map-offline a {
  color: inherit;
}

.map-list {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  padding-top: 8px;
  overflow: hidden;
}

.map-list h2 {
  flex: none;
  margin: 0 0 8px;
  font-size: var(--fs-lg);
}

.map-search {
  flex: none;
  margin-bottom: 8px;
}

.map-list-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.map-filter-menu {
  min-width: 240px;
  max-height: min(60vh, 420px);
  padding: 4px;
  overflow-y: auto;
}

.map-filter-item {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 4px 10px;
  border-radius: 12px;
  font-size: var(--fs-md);
  cursor: pointer;
}

.map-filter-item--disabled {
  opacity: 0.5;
}

.map-filter-sub {
  padding: 8px 10px 4px;
  font-size: var(--fs-sm);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--q-text-secondary);
}

@media (prefers-reduced-motion: reduce) {
  .map-pane {
    transition: none;
  }
}
</style>
