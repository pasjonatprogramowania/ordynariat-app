<script setup lang="ts">
/**
 * Punkty mapy (E3-10): mapa Leaflet z ikonami kategorii i klastrowaniem,
 * pod nią lista punktów z CRUD (nowy, edycja, usuwanie z potwierdzeniem).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import L from 'leaflet'
import type { Map as LeafletMap } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { escapeHtml } from '@ordynariat/ui'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import type { MapPoint } from '@ordynariat/shared'
import { mapPointFormSchema } from '@ordynariat/shared'
import { MAP_COLORS, OSM_ATTRIBUTION, OSM_MAX_ZOOM, OSM_TILE_URL } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'
import { useProgressiveList } from '@/composables/useProgressiveList'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import MoveDialog from '@/components/MoveDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'
import MapPointFormDialog from '@/components/content/MapPointFormDialog.vue'
import ImportDialog from '@/components/ImportDialog.vue'
import MapRouteFormDialog from '@/components/content/MapRouteFormDialog.vue'
import ReorderDialog from '@/components/ReorderDialog.vue'
import type { MapRoute } from '@ordynariat/shared'
import type { ReorderItem } from '@ordynariat/ui/ReorderList.vue'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import { clusterPoints, markerHtml } from '@/utils/mapPoints'
import { downloadCsv, toCsv } from '@/utils/csv'
import { nextSortOrder, persistSortOrder, sortByOrder } from '@/utils/reorder'

const { t, te } = useI18n()
const route = useRoute()
const context = useAdminContextStore()
const session = useAdminSessionStore()
const viewMode = useAdminViewModeStore()
const isPreview = computed(() => viewMode.isPreview)
/** Opiekun (ADR-0042): read-only - akcje zapisu ukryte. Podgląd też blokuje edycję. */
const canEdit = computed(() => session.canEdit && !isPreview.value)

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const { rowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const pagination = ref({ page: 1, rowsPerPage: rowsPerPage.value, rowsNumber: 0 })
const routesPagination = ref({ page: 1, rowsPerPage: rowsPerPage.value, rowsNumber: 0 })

/** Osobne selekcje tabel (punkty / trasy) - jak w Uczestnikach. */
const selectedPoints = ref<MapPoint[]>([])
const selectedRoutes = ref<MapRoute[]>([])
/** „Zaznacz wszystkie" - tylko ZAŁADOWANE wiersze (bez dociągania bazy). */
const allSelectedPoints = computed({
  get: () => points.value.length > 0 && selectedPoints.value.length === points.value.length,
  set: (value: boolean) => {
    selectedPoints.value = value ? [...points.value] : []
  },
})
const allSelectedRoutes = computed({
  get: () => routes.value.length > 0 && selectedRoutes.value.length === routes.value.length,
  set: (value: boolean) => {
    selectedRoutes.value = value ? [...routes.value] : []
  },
})

const points = ref<MapPoint[]>([])
const {
  visibleItems: visiblePoints,
  setSentinel,
  hasMore,
  reset: resetProgressive,
} = useProgressiveList(points)
const pointsTotal = ref(0)
const loading = ref(false)
const error = ref('')
const busy = ref(false)

const columns = computed(() => [
  { name: 'name', label: t('mapPoints.name'), field: 'name', align: 'left' as const },
  { name: 'category', label: t('mapPoints.category'), field: 'category', align: 'left' as const },
  { name: 'published', label: t('mapPoints.published'), field: 'isPublished', align: 'left' as const },
  { name: 'actions', label: t('common.actions'), field: 'id', align: 'right' as const },
])

const routeColumns = computed(() => [
  { name: 'name', label: t('mapRoutes.name'), field: 'name', align: 'left' as const },
  { name: 'legs', label: t('mapRoutes.legs'), field: 'from', align: 'left' as const },
  { name: 'published', label: t('mapRoutes.published'), field: 'isPublished', align: 'left' as const },
  { name: 'actions', label: t('common.actions'), field: 'id', align: 'right' as const },
])

const mapEl = ref<HTMLDivElement | null>(null)
const mapVisible = ref(true)
const toggleMap = (): void => {
  mapVisible.value = !mapVisible.value
  if (mapVisible.value) nextTick(() => map?.invalidateSize())
}
let map: LeafletMap | null = null
let markersLayer: L.LayerGroup | null = null
let spiderLayer: L.LayerGroup | null = null
/** Dopasowanie do punktów tylko raz - potem decyduje użytkownik. */
let fitted = false
let resizeObserver: ResizeObserver | null = null

/** Od tego zoomu pokazujemy pojedyncze ikony zamiast numerów skupisk. */
const CLUSTER_MAX_ZOOM = 15
/** Siatka na ekranie: punkty bliżej niż tyle pikseli dostają wspólny numer. */
const CLUSTER_GRID_PX = 44

/**
 * Ikona markera w divIcon - HTML z `markerHtml` (ta sama reguła co w webie:
 * `mdi-*` to ikona MDI, reszta to emoji; panel ładuje font MDI w main.ts).
 */
const markIcon = (icon: string | undefined, category: string | undefined): L.DivIcon =>
  L.divIcon({
    className: '',
    html: markerHtml(icon, category),
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    popupAnchor: [0, -24],
  })

const clusterIcon = (count: number): L.DivIcon =>
  L.divIcon({
    className: '',
    html: `<span style="display:flex;width:44px;height:44px;align-items:center;justify-content:center"><span style="display:flex;width:34px;height:34px;border-radius:50%;background:${MAP_COLORS.accent};color:${MAP_COLORS.halo};align-items:center;justify-content:center;font:600 14px/1 Poppins,sans-serif;border:2px solid ${MAP_COLORS.halo};box-shadow:0 1px 3px rgba(0,0,0,.4)">${count}</span></span>`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  })

const addMarker = (point: MapPoint): void => {
  if (!markersLayer) return
  const description = point.description ? `<br>${escapeHtml(point.description)}` : ''
  L.marker([point.lat, point.lng], {
    icon: markIcon(point.icon, point.category),
    title: point.name,
  })
    .bindPopup(`<strong>${escapeHtml(point.name)}</strong>${description}`)
    .addTo(markersLayer)
}

/** Rozłożenie skupiska wachlarzem, gdy kilka punktów leży w jednym miejscu. */
const spiderfy = (currentMap: L.Map, clustered: MapPoint[], lat: number, lng: number): void => {
  if (!spiderLayer) return
  spiderLayer.clearLayers()
  const zoom = currentMap.getZoom()
  const center = currentMap.project([lat, lng], zoom)
  const radius = 46
  clustered.forEach((point, index) => {
    const angle = (2 * Math.PI * index) / clustered.length - Math.PI / 2
    const position = L.point(center.x + radius * Math.cos(angle), center.y + radius * Math.sin(angle))
    const latlng = currentMap.unproject(position, zoom)
    const description = point.description ? `<br>${escapeHtml(point.description)}` : ''
    const marker = L.marker(latlng, {
      icon: markIcon(point.icon, point.category),
      title: point.name,
    }).bindPopup(`<strong>${escapeHtml(point.name)}</strong>${description}`)
    spiderLayer?.addLayer(marker)
    spiderLayer?.addLayer(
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

/** Trasy (kontrakt `map_routes`) - repo dowiezie równoległy agent B1. */
type MapRoutesRepo = {
  list: (
    pilgrimageId: string,
  ) => Promise<{ ok: true; data: MapRoute[] } | { ok: false; error: { message: string } }>
  listPage: (
    pilgrimageId: string,
    options?: { page?: number; perPage?: number; sort?: string; filter?: string },
  ) => Promise<
    | { ok: true; data: { items: MapRoute[]; totalItems: number; page: number; totalPages?: number } }
    | { ok: false; error: { message: string } }
  >
  remove: (id: string) => Promise<{ ok: true } | { ok: false; error: { message: string } }>
  update: (
    id: string,
    patch: Partial<import('@ordynariat/shared').MapRouteFormInput>,
    options?: { expectedUpdatedAt?: string },
  ) => Promise<{ ok: true; data: MapRoute } | { ok: false; error: { message: string } }>
}

const routesRepo = (): MapRoutesRepo | null =>
  (adminRepos as unknown as { mapRoutes?: MapRoutesRepo }).mapRoutes ?? null

const routes = ref<MapRoute[]>([])
const routesTotal = ref(0)
const routesLayer: { current: L.LayerGroup | null } = { current: null }
const routesReorderOpen = ref(false)
const routesReorderLoading = ref(false)
const routesReorderSaving = ref(false)
const routesReorderRecords = ref<MapRoute[]>([])
const routesReorderItems = computed<ReorderItem[]>(() =>
  routesReorderRecords.value.map((route) => ({ id: route.id, label: route.name })),
)

/** Podgląd pokazuje tylko opublikowane punkty i trasy (issue #337). */
const publishedPoints = computed(() => points.value.filter((point) => point.isPublished))
const mapVisiblePoints = computed(() => (isPreview.value ? publishedPoints.value : points.value))
const mapVisibleRoutes = computed(() =>
  isPreview.value ? routes.value.filter((route) => route.isPublished) : routes.value,
)

/** Trasa to linia między punktami - rysowana, gdy obie końcówki istnieją. */
const syncRoutes = (): void => {
  const layer = routesLayer.current
  if (!map || !layer) return
  layer.clearLayers()
  const byId = new Map(mapVisiblePoints.value.map((point) => [point.id, point]))
  for (const route of mapVisibleRoutes.value) {
    const from = byId.get(route.from)
    const to = byId.get(route.to)
    if (!from || !to) continue
    layer.addLayer(
      L.polyline(
        [
          [from.lat, from.lng],
          [to.lat, to.lng],
        ],
        { color: MAP_COLORS.ink, weight: 3, opacity: 0.8, dashArray: '8 6' },
      ).bindPopup(`<strong>${escapeHtml(route.name)}</strong>`),
    )
  }
}

/** Markery zawsze z bieżącej listy - jedno miejsce synchronizacji z tabelą. */
const syncMarkers = (): void => {
  if (!map || !markersLayer) return
  markersLayer.clearLayers()
  const currentMap = map
  const zoom = currentMap.getZoom()

  if (zoom >= CLUSTER_MAX_ZOOM) {
    for (const point of mapVisiblePoints.value) addMarker(point)
  } else {
    const clusters = clusterPoints(
      mapVisiblePoints.value,
      (lat, lng) => currentMap.project([lat, lng], zoom),
      CLUSTER_GRID_PX,
    )
    for (const cluster of clusters) {
      if (cluster.points.length === 1) {
        const point = cluster.points[0]
        if (point) addMarker(point)
        continue
      }
      const marker = L.marker([cluster.lat, cluster.lng], { icon: clusterIcon(cluster.points.length) })
      marker.on('click', () => spiderfy(currentMap, cluster.points, cluster.lat, cluster.lng))
      markersLayer.addLayer(marker)
    }
  }

  if (!fitted && mapVisiblePoints.value.length > 0) {
    fitted = true
    currentMap.fitBounds(
      L.latLngBounds(mapVisiblePoints.value.map((point) => [point.lat, point.lng] as [number, number])),
      { padding: [24, 24], maxZoom: CLUSTER_MAX_ZOOM },
    )
  }
  syncRoutes()
}

/** Przełączenie Edycja/Podgląd natychmiast przerysowuje mapę i trasy. */
watch(isPreview, () => syncMarkers())

watch(pilgrimageId, () => resetProgressive())

/** Klik w wiersz listy: wyśrodkuj punkt i pokaż pojedyncze ikony. */
const focusPoint = (point: MapPoint): void => {
  map?.setView([point.lat, point.lng], CLUSTER_MAX_ZOOM)
}

const onRowClick = (_event: Event, row: MapPoint): void => {
  focusPoint(row)
}

const fetchAll = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    const load = () =>
      adminRepos.mapPoints.listPage(pilgrimageId.value, {
        page: pagination.value.page,
        perPage: pagination.value.rowsPerPage,
        // map_points NIE MA pola sort_order (jest w map_routes) - sortujemy po nazwie.
        sort: 'name',
      })
    let result = await load()
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    const totalPages = result.data.totalPages ?? 0
    if (pagination.value.page > totalPages && totalPages > 0) {
      pagination.value.page = totalPages
      result = await load()
      if (!result.ok) {
        error.value = result.error.message
        return
      }
    }
    points.value = result.data.items
    pointsTotal.value = result.data.totalItems
    pagination.value.rowsNumber = result.data.totalItems
    selectedPoints.value = []
    resetProgressive()
    syncMarkers()
    await fetchRoutes()
  } finally {
    loading.value = false
  }
}

const onRequestPoints = (props: { pagination: { page: number; rowsPerPage: number } }): void => {
  pagination.value = { ...pagination.value, ...props.pagination }
  void fetchAll()
}

const onRequestRoutes = (props: { pagination: { page: number; rowsPerPage: number } }): void => {
  routesPagination.value = { ...routesPagination.value, ...props.pagination }
  void fetchRoutes()
}

/** Trasy są opcjonalne, dopóki B1 nie dowiezie repo `mapRoutes`. */
const fetchRoutes = async (): Promise<void> => {
  const repo = routesRepo()
  if (!repo) {
    routes.value = []
    routesTotal.value = 0
    routesPagination.value.rowsNumber = 0
    selectedRoutes.value = []
    return
  }
  const load = () =>
    repo.listPage(pilgrimageId.value, {
      page: routesPagination.value.page,
      perPage: routesPagination.value.rowsPerPage,
      sort: 'sort_order,name',
    })
  let result = await load()
  if (result.ok) {
    const totalPages = result.data.totalPages ?? 0
    if (routesPagination.value.page > totalPages && totalPages > 0) {
      routesPagination.value.page = totalPages
      result = await load()
    }
  }
  if (result.ok) {
    routes.value = sortByOrder(result.data.items, (a, b) => a.name.localeCompare(b.name, 'pl'))
    routesTotal.value = result.data.totalItems
    routesPagination.value.rowsNumber = result.data.totalItems
    selectedRoutes.value = []
    syncRoutes()
  }
}

const openRoutesReorder = async (): Promise<void> => {
  const repo = routesRepo()
  if (!repo || !canEdit.value) return
  routesReorderOpen.value = true
  routesReorderLoading.value = true
  try {
    const result = await repo.listPage(pilgrimageId.value, {
      page: 1,
      perPage: 500,
      sort: 'sort_order,name',
    })
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error'), position: 'top' })
      routesReorderOpen.value = false
      return
    }
    routesReorderRecords.value = sortByOrder(result.data.items, (a, b) => a.name.localeCompare(b.name, 'pl'))
  } finally {
    routesReorderLoading.value = false
  }
}

const saveRoutesOrder = async (orderedIds: string[]): Promise<void> => {
  const repo = routesRepo()
  if (!repo || !canEdit.value || routesReorderSaving.value) return
  const prev = routesReorderRecords.value
  const byId = new Map(prev.map((route) => [route.id, route]))
  const next = orderedIds.map((id) => byId.get(id)).filter((route): route is MapRoute => Boolean(route))
  if (next.length !== prev.length) return
  routesReorderSaving.value = true
  try {
    const result = await persistSortOrder(prev, next, (id, sortOrder, expectedUpdatedAt) =>
      repo.update(id, { sortOrder }, { expectedUpdatedAt }),
    )
    if (!result.ok) {
      Notify.create({ type: 'negative', message: t('reorder.failed'), position: 'top' })
      return
    }
    routesReorderOpen.value = false
    Notify.create({ type: 'positive', message: t('reorder.saved'), position: 'top' })
    await fetchRoutes()
  } finally {
    routesReorderSaving.value = false
  }
}

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  if (mapEl.value) {
    map = L.map(mapEl.value, { zoomControl: false }).setView([52.23, 21.01], 10)
    L.control.zoom({ position: 'topright' }).addTo(map)
    L.tileLayer(OSM_TILE_URL, {
      maxZoom: OSM_MAX_ZOOM,
      attribution: OSM_ATTRIBUTION,
    }).addTo(map)
    markersLayer = L.layerGroup().addTo(map)
    spiderLayer = L.layerGroup().addTo(map)
    routesLayer.current = L.layerGroup().addTo(map)
    map.on('zoomend', () => {
      spiderLayer?.clearLayers()
      syncMarkers()
    })
    map.on('click', () => spiderLayer?.clearLayers())
    // Telefon: kontener może dostać rozmiar dopiero po zamknięciu szuflady.
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => map?.invalidateSize())
      resizeObserver.observe(mapEl.value)
    }
  }
  await fetchAll()
  map?.invalidateSize()
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  map?.remove()
  map = null
  markersLayer = null
})

/** Własna kategoria organizatora nie ma klucza tłumaczenia - pokazujemy ją wprost. */
const categoryLabel = (point: MapPoint): string => {
  if (!point.category) return t('mapPoints.categories.inne')
  const key = `mapPoints.categories.${point.category}`
  return te(key) ? t(key) : point.category
}

const existingCategories = computed(() => [
  ...new Set(points.value.map((point) => point.category).filter((c): c is string => Boolean(c))),
])

const pointName = (id: string): string => points.value.find((p) => p.id === id)?.name ?? '…'

/* ------------------------- tworzenie / edycja ------------------------- */

const formOpen = ref(false)
const formTarget = ref<MapPoint | null>(null)

const openCreate = (): void => {
  formTarget.value = null
  formOpen.value = true
}

const openEdit = (point: MapPoint): void => {
  formTarget.value = point
  formOpen.value = true
}

/* ------------------------- trasy: tworzenie / edycja / usuwanie ------------------------- */

const routeFormOpen = ref(false)
const routeFormTarget = ref<MapRoute | null>(null)
const routeDeleteOpen = ref(false)
const routeDeleteTarget = ref<MapRoute | null>(null)

const openCreateRoute = (): void => {
  routeFormTarget.value = null
  routeFormOpen.value = true
}

const openEditRoute = (route: MapRoute): void => {
  routeFormTarget.value = route
  routeFormOpen.value = true
}

const askDeleteRoute = (route: MapRoute): void => {
  routeDeleteTarget.value = route
  routeDeleteOpen.value = true
}

const confirmDeleteRoute = async (): Promise<void> => {
  const target = routeDeleteTarget.value
  const repo = routesRepo()
  if (!target || !repo) return
  busy.value = true
  try {
    const result = await repo.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    routeDeleteOpen.value = false
    Notify.create({ type: 'positive', message: t('mapRoutes.removed') })
    await fetchRoutes()
  } finally {
    busy.value = false
  }
}

useRefreshOnResume(() => {
  if (!formOpen.value) return fetchAll()
})

/* ------------------------- import CSV ------------------------- */

/** Kolumny importu = pola formularza punktu (współrzędne dziesiętne, kropka lub przecinek). */
const importOpen = ref(false)

const importColumns = computed(() => [
  { key: 'name', label: t('mapPoints.name'), required: true, format: 'tekst' },
  { key: 'category', label: t('mapPoints.category'), required: false, format: 'tekst' },
  {
    key: 'lat',
    label: t('mapPoints.lat'),
    required: true,
    format: 'szerokość geograficzna (liczba, przecinek dozwolony)',
  },
  {
    key: 'lng',
    label: t('mapPoints.lng'),
    required: true,
    format: 'długość geograficzna (liczba, przecinek dozwolony)',
  },
  { key: 'description', label: t('mapPoints.description'), required: false, format: 'tekst' },
])

const importExampleRow = ['Postój', 'parking', '52.23', '21.01', 'Miejsce odpoczynku']

const toCoordinate = (value: string | undefined): number | undefined => {
  const text = (value ?? '').trim().replace(',', '.')
  if (!text) return undefined
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : Number.NaN
}

const buildMapPointPayload = (row: Record<string, string>) => ({
  pilgrimage: pilgrimageId.value,
  name: (row.name ?? '').trim(),
  category: (row.category ?? '').trim() || undefined,
  lat: toCoordinate(row.lat),
  lng: toCoordinate(row.lng),
  description: (row.description ?? '').trim() || undefined,
  isPublished: false,
})

const validateImportRow = (row: Record<string, string>): string | null => {
  const result = mapPointFormSchema.safeParse(buildMapPointPayload(row))
  if (result.success) return null
  return result.error.issues[0]?.message ?? t('common.error')
}

const importImportRow = async (row: Record<string, string>): Promise<{ ok: boolean; error?: string }> => {
  // Dialog woła import tylko po zielonym dry-runie; ponowna walidacja
  // zawęża typy (lat/lng są liczbami) i chroni przed obejściem UI.
  const parsed = mapPointFormSchema.safeParse(buildMapPointPayload(row))
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? t('common.error') }
  }
  const result = await adminRepos.mapPoints.create(parsed.data)
  if (result.ok) return { ok: true }
  return { ok: false, error: result.error.message }
}

const onImported = async (): Promise<void> => {
  await fetchAll()
}

/* ------------------------- eksport CSV ------------------------- */

/** Eksport punktów w formacie importu (`;`, BOM, CRLF) - odwrotność importRow. Trasy pominięte. */
const exportMapPoints = async (): Promise<void> => {
  const result = await adminRepos.mapPoints.list(pilgrimageId.value, { page: 1, perPage: 500 })
  if (!result.ok) {
    Notify.create({ type: 'negative', message: result.error.message })
    return
  }
  const csv = toCsv(
    result.data.map((point) => ({
      name: point.name,
      category: point.category ?? '',
      lat: String(point.lat),
      lng: String(point.lng),
      description: point.description ?? '',
    })),
    importColumns.value.map((column) => ({ key: column.key, label: column.label })),
  )
  const saved = await downloadCsv(`punkty-mapy-${pilgrimageId.value}.csv`, csv)
  if (!saved) {
    Notify.create({ type: 'warning', message: t('consents.exportUnavailable') })
    return
  }
  Notify.create({ type: 'positive', message: t('participants.exported', { count: result.data.length }) })
}

/* ------------------------- usuwanie z potwierdzeniem nazwy ------------------------- */

const deleteOpen = ref(false)
const deleteTarget = ref<MapPoint | null>(null)
const deleteConfirm = ref('')

const askDelete = (point: MapPoint): void => {
  deleteTarget.value = point
  deleteConfirm.value = ''
  deleteOpen.value = true
}

const deleteMismatch = computed(() => deleteConfirm.value.trim() !== (deleteTarget.value?.name ?? ''))

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target || deleteMismatch.value) return
  busy.value = true
  try {
    const result = await adminRepos.mapPoints.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('mapPoints.removed') })
    await fetchAll()
  } finally {
    busy.value = false
  }
}

/* ------------------------- akcje zbiorcze ------------------------- */

const bulkBusy = ref(false)
const bulkDeletePointsOpen = ref(false)
const bulkPublishPointsOpen = ref(false)
const bulkDeleteRoutesOpen = ref(false)
const bulkPublishRoutesOpen = ref(false)
const moveOpen = ref(false)

/** Etykieta publikacji wg stanu zaznaczenia (wszystkie opublikowane -> wycofaj). */
const pointsPublishLabel = computed(() =>
  selectedPoints.value.length > 0 && selectedPoints.value.every((point) => point.isPublished)
    ? t('bulk.unpublish')
    : t('bulk.publish'),
)
const routesPublishLabel = computed(() =>
  selectedRoutes.value.length > 0 && selectedRoutes.value.every((route) => route.isPublished)
    ? t('bulk.unpublish')
    : t('bulk.publish'),
)
/** Docelowa flaga publikacji (odwrotność „wszystkie opublikowane"). */
const pointsPublishTarget = computed(() => !selectedPoints.value.every((point) => point.isPublished))
const routesPublishTarget = computed(() => !selectedRoutes.value.every((route) => route.isPublished))

/**
 * Pętla zbiorcza BEZ expectedUpdatedAt; błędy cząstkowe -> Notify
 * negatywny, a potem i tak reload + wyczyszczenie zaznaczenia.
 */
const runBulk = async (
  ids: string[],
  action: (id: string) => Promise<{ ok: boolean }>,
  successMessage: string,
): Promise<void> => {
  bulkBusy.value = true
  let failed = 0
  try {
    for (const id of ids) {
      const result = await action(id)
      if (!result.ok) failed += 1
    }
    if (failed > 0) {
      Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    } else {
      Notify.create({ type: 'positive', message: successMessage })
    }
  } finally {
    bulkBusy.value = false
  }
}

const confirmBulkDeletePoints = async (): Promise<void> => {
  const ids = selectedPoints.value.map((point) => point.id)
  if (ids.length === 0) return
  await runBulk(ids, (id) => adminRepos.mapPoints.remove(id), t('bulk.deletedOk', { count: ids.length }))
  bulkDeletePointsOpen.value = false
  selectedPoints.value = []
  await fetchAll()
}

const confirmBulkPublishPoints = async (): Promise<void> => {
  const target = pointsPublishTarget.value
  const ids = selectedPoints.value.map((point) => point.id)
  if (ids.length === 0) return
  await runBulk(
    ids,
    (id) => adminRepos.mapPoints.update(id, { isPublished: target }),
    t('bulk.savedOk', { count: ids.length }),
  )
  bulkPublishPointsOpen.value = false
  selectedPoints.value = []
  await fetchAll()
}

/** MoveDialog nie pokazuje liczby - doklejamy ją do tytułu. */
const moveTitle = computed(
  () => `${t('bulk.moveTitle')} — ${t('bulk.selected', { count: selectedPoints.value.length })}`,
)

const confirmMovePoints = async (pilgrimageId: string): Promise<void> => {
  const ids = selectedPoints.value.map((point) => point.id)
  if (ids.length === 0) return
  await runBulk(
    ids,
    (id) => adminRepos.mapPoints.update(id, { pilgrimage: pilgrimageId }),
    t('bulk.savedOk', { count: ids.length }),
  )
  selectedPoints.value = []
  await fetchAll()
}

const confirmBulkDeleteRoutes = async (): Promise<void> => {
  const repo = routesRepo()
  if (!repo) return
  const ids = selectedRoutes.value.map((route) => route.id)
  if (ids.length === 0) return
  await runBulk(ids, (id) => repo.remove(id), t('bulk.deletedOk', { count: ids.length }))
  bulkDeleteRoutesOpen.value = false
  selectedRoutes.value = []
  await fetchRoutes()
}

const confirmBulkPublishRoutes = async (): Promise<void> => {
  const repo = routesRepo()
  if (!repo) return
  const target = routesPublishTarget.value
  const ids = selectedRoutes.value.map((route) => route.id)
  if (ids.length === 0) return
  await runBulk(
    ids,
    (id) => repo.update(id, { isPublished: target }),
    t('bulk.savedOk', { count: ids.length }),
  )
  bulkPublishRoutesOpen.value = false
  selectedRoutes.value = []
  await fetchRoutes()
}
</script>

<template>
  <div class="q-layout-padding">
    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="fetchAll" />
      </template>
    </q-banner>

    <q-banner v-if="!context.hasContext" dense class="bg-warning text-black q-mb-md">
      {{ t('context.missing') }}. {{ t('context.missingHint') }}
    </q-banner>

    <div class="row q-mb-sm">
      <q-btn
        outline
        color="primary"
        no-caps
        class="q-btn--action"
        :icon="mapVisible ? 'mdi-chevron-up' : 'mdi-chevron-down'"
        :label="mapVisible ? t('mapPoints.hideMap', 'Ukryj mapę') : t('mapPoints.showMap', 'Pokaż mapę')"
        @click="toggleMap"
      />
    </div>
    <div v-show="mapVisible" class="map-sticky q-mb-md">
      <div ref="mapEl" class="map-canvas" data-testid="admin-mappoints-map" />
    </div>

    <template v-if="!isPreview">
      <p class="text-body2 text-grey-7 q-mb-sm">{{ t('mapPoints.eventHint') }}</p>

      <div v-if="isGrid" class="row items-center q-mb-sm">
        <q-checkbox
          v-model="allSelectedPoints"
          :label="t('common.selectAll')"
          data-testid="admin-mappoints-select-all"
          style="min-width: 44px; min-height: 44px"
        />
      </div>

      <div v-if="canEdit" data-testid="admin-mappoints-bulk">
        <BulkActionsBar
          :count="selectedPoints.length"
          show-assign
          show-publish
          :publish-label="pointsPublishLabel"
          @delete="bulkDeletePointsOpen = true"
          @assign="moveOpen = true"
          @publish="bulkPublishPointsOpen = true"
        />
      </div>

      <div class="utd-admin-bar">
        <q-btn
          v-if="canEdit"
          color="primary"
          no-caps
          icon="mdi-plus"
          :label="t('mapPoints.create')"
          class="utd-admin-bar__button"
          @click="openCreate"
        />
        <q-btn
          v-if="canEdit"
          outline
          color="primary"
          no-caps
          icon="mdi-ray-start-arrow"
          :label="t('mapRoutes.create')"
          class="utd-admin-bar__button"
          :disable="points.length < 2"
          @click="openCreateRoute"
        />
        <div class="utd-admin-bar__io">
          <q-btn
            v-if="canEdit"
            outline
            color="primary"
            no-caps
            icon="mdi-upload"
            :label="t('common.import')"
            class="utd-admin-bar__button"
            data-testid="admin-mappoints-import-open"
            style="min-height: 44px"
            @click="importOpen = true"
          />
          <q-btn
            outline
            color="primary"
            no-caps
            icon="mdi-download"
            :label="t('common.export')"
            class="utd-admin-bar__button"
            data-testid="admin-mappoints-export"
            style="min-height: 44px"
            @click="exportMapPoints"
          />
        </div>
      </div>

      <q-table
        v-model:pagination="pagination"
        v-model:selected="selectedPoints"
        separator="horizontal"
        :rows="visiblePoints"
        :columns="columns"
        row-key="id"
        selection="multiple"
        :grid="isGrid"
        :rows-per-page-options="rowsPerPageOptions"
        :rows-number="pointsTotal"
        :loading="loading"
        data-testid="admin-mappoints-table"
        :no-data-label="t('mapPoints.empty')"
        @row-click="onRowClick"
        @request="onRequestPoints"
      >
        <template #body-cell-category="props">
          <q-td :props="props">{{ categoryLabel(props.row) }}</q-td>
        </template>
        <template #body-cell-published="props">
          <q-td :props="props">
            <q-badge :color="props.row.isPublished ? 'positive' : 'grey-6'">
              {{ props.row.isPublished ? t('mapPoints.published') : t('common.no') }}
            </q-badge>
          </q-td>
        </template>
        <template #body-cell-actions="props">
          <q-td :props="props" class="text-right">
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              color="primary"
              icon="mdi-pencil"
              :label="t('common.edit')"
              class="utd-touch"
              :aria-label="t('common.edit')"
              :data-testid="`admin-mappoint-edit-${props.row.id}`"
              @click.stop="openEdit(props.row)"
            />
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              icon="mdi-delete"
              color="negative"
              :label="t('common.delete')"
              class="utd-touch"
              :aria-label="t('common.delete')"
              :data-testid="`admin-mappoint-delete-${props.row.id}`"
              @click.stop="askDelete(props.row)"
            />
          </q-td>
        </template>
        <template #item="props">
          <ResponsiveTableCard :title="props.row.name" :testid="`admin-row-${props.row.id}`">
            <template #select>
              <q-checkbox
                v-model="props.selected"
                dense
                :data-testid="`admin-row-${props.row.id}-select`"
                style="min-width: 44px; min-height: 44px"
              />
            </template>
            <div class="rtc-field">
              <span class="rtc-label">{{ t('mapPoints.category') }}</span>
              <span class="rtc-value">{{ categoryLabel(props.row) }}</span>
            </div>
            <div class="rtc-field">
              <span class="rtc-label">{{ t('mapPoints.published') }}</span>
              <span class="rtc-value">
                <q-badge :color="props.row.isPublished ? 'positive' : 'grey-6'">
                  {{ props.row.isPublished ? t('mapPoints.published') : t('common.no') }}
                </q-badge>
              </span>
            </div>
            <template #actions>
              <q-btn
                v-if="canEdit"
                flat
                no-caps
                color="primary"
                icon="mdi-pencil"
                :label="t('common.edit')"
                @click="openEdit(props.row)"
              />
              <q-btn
                v-if="canEdit"
                flat
                no-caps
                color="negative"
                icon="mdi-delete"
                :label="t('common.delete')"
                :data-testid="`admin-mappoint-delete-${props.row.id}`"
                @click="askDelete(props.row)"
              />
            </template>
          </ResponsiveTableCard>
        </template>
      </q-table>
      <div v-if="hasMore" :ref="setSentinel" aria-hidden="true" class="q-mt-sm">
        <q-skeleton type="rect" height="56px" />
      </div>

      <div class="row items-center justify-between q-gutter-sm q-mt-lg q-mb-sm">
        <h2 class="text-subtitle1 q-my-none">{{ t('mapRoutes.title') }}</h2>
        <q-btn
          v-if="canEdit && routesTotal > 1"
          outline
          no-caps
          color="primary"
          icon="mdi-swap-vertical"
          :label="t('reorder.button')"
          style="min-height: 44px"
          data-testid="admin-maproutes-reorder-open"
          @click="openRoutesReorder"
        />
      </div>

      <div v-if="isGrid" class="row items-center q-mb-sm">
        <q-checkbox
          v-model="allSelectedRoutes"
          :label="t('common.selectAll')"
          data-testid="admin-maproutes-select-all"
          style="min-width: 44px; min-height: 44px"
        />
      </div>

      <div v-if="canEdit" data-testid="admin-maproutes-bulk">
        <BulkActionsBar
          :count="selectedRoutes.length"
          show-publish
          :publish-label="routesPublishLabel"
          @delete="bulkDeleteRoutesOpen = true"
          @publish="bulkPublishRoutesOpen = true"
        />
      </div>

      <q-table
        v-model:pagination="routesPagination"
        v-model:selected="selectedRoutes"
        separator="horizontal"
        :rows="routes"
        :columns="routeColumns"
        row-key="id"
        selection="multiple"
        :grid="isGrid"
        :rows-per-page-options="rowsPerPageOptions"
        :rows-number="routesTotal"
        :loading="loading"
        data-testid="admin-maproutes-table"
        :no-data-label="t('mapRoutes.empty')"
        @request="onRequestRoutes"
      >
        <template #body-cell-legs="props">
          <q-td :props="props">{{ pointName(props.row.from) }} → {{ pointName(props.row.to) }}</q-td>
        </template>
        <template #body-cell-published="props">
          <q-td :props="props">
            <q-badge :color="props.row.isPublished ? 'positive' : 'grey-6'">
              {{ props.row.isPublished ? t('mapRoutes.published') : t('common.no') }}
            </q-badge>
          </q-td>
        </template>
        <template #body-cell-actions="props">
          <q-td :props="props" class="text-right">
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              color="primary"
              icon="mdi-pencil"
              :label="t('common.edit')"
              class="utd-touch"
              :aria-label="t('common.edit')"
              :data-testid="`admin-maproute-edit-${props.row.id}`"
              @click.stop="openEditRoute(props.row)"
            />
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              icon="mdi-delete"
              color="negative"
              :label="t('common.delete')"
              class="utd-touch"
              :aria-label="t('common.delete')"
              :data-testid="`admin-maproute-delete-${props.row.id}`"
              @click.stop="askDeleteRoute(props.row)"
            />
          </q-td>
        </template>
        <template #item="props">
          <ResponsiveTableCard :title="props.row.name" :testid="`admin-maproute-row-${props.row.id}`">
            <template #select>
              <q-checkbox
                v-model="props.selected"
                dense
                :data-testid="`admin-maproute-row-${props.row.id}-select`"
                style="min-width: 44px; min-height: 44px"
              />
            </template>
            <div class="rtc-field">
              <span class="rtc-label">{{ t('mapRoutes.legs') }}</span>
              <span class="rtc-value">{{ pointName(props.row.from) }} → {{ pointName(props.row.to) }}</span>
            </div>
            <div class="rtc-field">
              <span class="rtc-label">{{ t('mapRoutes.published') }}</span>
              <span class="rtc-value">
                <q-badge :color="props.row.isPublished ? 'positive' : 'grey-6'">
                  {{ props.row.isPublished ? t('mapRoutes.published') : t('common.no') }}
                </q-badge>
              </span>
            </div>
            <template #actions>
              <q-btn
                v-if="canEdit"
                flat
                no-caps
                color="primary"
                icon="mdi-pencil"
                :label="t('common.edit')"
                @click="openEditRoute(props.row)"
              />
              <q-btn
                v-if="canEdit"
                flat
                no-caps
                color="negative"
                icon="mdi-delete"
                :label="t('common.delete')"
                :data-testid="`admin-maproute-delete-${props.row.id}`"
                @click="askDeleteRoute(props.row)"
              />
            </template>
          </ResponsiveTableCard>
        </template>
      </q-table>
      <div class="lt-md q-py-xl" aria-hidden="true" />

      <MapPointFormDialog
        v-if="canEdit"
        v-model="formOpen"
        :pilgrimage-id="pilgrimageId"
        :point="formTarget"
        :existing-categories="existingCategories"
        @saved="fetchAll"
      />

      <ImportDialog
        v-if="canEdit"
        v-model="importOpen"
        :title="t('mapPoints.title')"
        template-filename="punkty-mapy-wzor.csv"
        :columns="importColumns"
        :example-row="importExampleRow"
        :validate-row="validateImportRow"
        :import-row="importImportRow"
        @imported="onImported"
      />

      <MapRouteFormDialog
        v-if="canEdit"
        v-model="routeFormOpen"
        :pilgrimage-id="pilgrimageId"
        :points="points"
        :route="routeFormTarget"
        :default-sort-order="Math.max(nextSortOrder(routes), routesTotal)"
        @saved="fetchRoutes"
      />

      <ReorderDialog
        v-if="canEdit"
        v-model="routesReorderOpen"
        :title="t('reorder.title')"
        :items="routesReorderItems"
        :loading="routesReorderLoading"
        :saving="routesReorderSaving"
        @save="saveRoutesOrder"
      />

      <q-dialog v-model="deleteOpen" persistent>
        <q-card style="min-width: 360px; max-width: 480px">
          <q-card-section>
            <div class="text-h6">{{ t('mapPoints.removeTitle') }}</div>
          </q-card-section>
          <q-card-section class="q-gutter-sm">
            <p>{{ t('mapPoints.removeConfirm', { name: deleteTarget?.name }) }}</p>
            <q-input
              v-model="deleteConfirm"
              :label="t('mapPoints.name')"
              outlined
              dense
              data-testid="admin-mappoint-delete-confirm"
              :error="deleteConfirm.length > 0 && deleteMismatch"
              :error-message="t('validation.confirmation')"
            />
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
            <q-btn
              color="negative"
              no-caps
              :label="t('common.delete')"
              :disable="deleteMismatch"
              :loading="busy"
              data-testid="admin-mappoint-delete-submit"
              @click="confirmDelete"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <q-dialog v-model="routeDeleteOpen" persistent>
        <q-card style="min-width: 360px; max-width: 480px" data-testid="admin-maproute-delete-dialog">
          <q-card-section>
            <div class="text-h6">{{ t('mapRoutes.removeTitle') }}</div>
          </q-card-section>
          <q-card-section>
            <p>{{ t('mapRoutes.removeConfirm', { name: routeDeleteTarget?.name }) }}</p>
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="routeDeleteOpen = false" />
            <q-btn
              color="negative"
              no-caps
              :label="t('common.delete')"
              :loading="busy"
              data-testid="admin-maproute-delete-submit"
              @click="confirmDeleteRoute"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <MoveDialog v-if="canEdit" v-model="moveOpen" :title="moveTitle" @save="confirmMovePoints" />

      <q-dialog v-model="bulkDeletePointsOpen" persistent>
        <q-card style="min-width: 360px; max-width: 480px" data-testid="admin-mappoints-bulk-delete">
          <q-card-section>
            <div class="text-h6">{{ t('bulk.deleteTitle') }}</div>
          </q-card-section>
          <q-card-section>
            <p>{{ t('bulk.deleteConfirm', { count: selectedPoints.length }) }}</p>
          </q-card-section>
          <q-card-actions align="right">
            <q-btn
              flat
              no-caps
              :label="t('common.cancel')"
              data-testid="admin-mappoints-bulk-delete-cancel"
              @click="bulkDeletePointsOpen = false"
            />
            <q-btn
              color="negative"
              no-caps
              :label="t('common.delete')"
              :loading="bulkBusy"
              data-testid="admin-mappoints-bulk-delete-confirm"
              @click="confirmBulkDeletePoints"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <q-dialog v-model="bulkPublishPointsOpen" persistent>
        <q-card style="min-width: 360px; max-width: 480px" data-testid="admin-mappoints-bulk-publish">
          <q-card-section>
            <div class="text-h6">{{ pointsPublishLabel }}</div>
          </q-card-section>
          <q-card-section>
            <p>{{ t('bulk.selected', { count: selectedPoints.length }) }}</p>
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="bulkPublishPointsOpen = false" />
            <q-btn
              color="primary"
              no-caps
              :label="pointsPublishLabel"
              :loading="bulkBusy"
              data-testid="admin-mappoints-bulk-publish-confirm"
              @click="confirmBulkPublishPoints"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <q-dialog v-model="bulkDeleteRoutesOpen" persistent>
        <q-card style="min-width: 360px; max-width: 480px" data-testid="admin-maproutes-bulk-delete">
          <q-card-section>
            <div class="text-h6">{{ t('bulk.deleteTitle') }}</div>
          </q-card-section>
          <q-card-section>
            <p>{{ t('bulk.deleteConfirm', { count: selectedRoutes.length }) }}</p>
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="bulkDeleteRoutesOpen = false" />
            <q-btn
              color="negative"
              no-caps
              :label="t('common.delete')"
              :loading="bulkBusy"
              data-testid="admin-maproutes-bulk-delete-confirm"
              @click="confirmBulkDeleteRoutes"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <q-dialog v-model="bulkPublishRoutesOpen" persistent>
        <q-card style="min-width: 360px; max-width: 480px" data-testid="admin-maproutes-bulk-publish">
          <q-card-section>
            <div class="text-h6">{{ routesPublishLabel }}</div>
          </q-card-section>
          <q-card-section>
            <p>{{ t('bulk.selected', { count: selectedRoutes.length }) }}</p>
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="bulkPublishRoutesOpen = false" />
            <q-btn
              color="primary"
              no-caps
              :label="routesPublishLabel"
              :loading="bulkBusy"
              data-testid="admin-maproutes-bulk-publish-confirm"
              @click="confirmBulkPublishRoutes"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>
    </template>

    <template v-else>
      <EmptyState
        v-if="!loading && publishedPoints.length === 0"
        icon="mdi-map-marker-off-outline"
        :title="t('mapPoints.empty')"
      />
      <q-list v-else bordered separator role="none" data-testid="admin-mappoints-preview-list">
        <q-item v-for="point in publishedPoints" :key="point.id" clickable @click="focusPoint(point)">
          <q-item-section avatar>
            <q-icon name="mdi-map-marker-outline" color="primary" />
          </q-item-section>
          <q-item-section>
            <q-item-label>{{ point.name }}</q-item-label>
            <q-item-label v-if="point.category || point.description" caption>
              {{ [categoryLabel(point), point.description].filter(Boolean).join(' · ') }}
            </q-item-label>
          </q-item-section>
          <q-item-section side>
            <q-icon name="mdi-crosshairs-gps" aria-hidden="true" />
          </q-item-section>
        </q-item>
      </q-list>
    </template>
  </div>
</template>

<style scoped>
/* Mapa zostaje na górze, gdy lista punktów się przewija. */
.map-sticky {
  position: sticky;
  top: 0;
  z-index: 5;
  background: var(--q-background);
  padding-top: 4px;
}

.map-canvas {
  height: 320px;
  width: 100%;
  border-radius: 12px;
}

/* Dotyk: kontrolki zoomu Leafleta min. 44x44 px (AGENTS.md § 14). */
:deep(.leaflet-control-zoom a) {
  width: 44px;
  height: 44px;
  line-height: 44px;
  font-size: var(--fs-lg);
}

/* CRUD i „Nowy punkt” mają min. 44x44 px. */
.utd-touch {
  min-width: 44px;
  min-height: 44px;
}
</style>
