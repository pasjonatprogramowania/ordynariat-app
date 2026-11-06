<script setup lang="ts">
/**
 * Punkty mapy (E3-10): mapa Leaflet z ikonami kategorii i klastrowaniem,
 * pod nią lista punktów z CRUD (nowy, edycja, usuwanie z potwierdzeniem).
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import L from 'leaflet'
import type { Map as LeafletMap } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { escapeHtml } from '@ordynariat/ui'
import type { MapPoint } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import MapPointFormDialog from '@/components/content/MapPointFormDialog.vue'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import { categoryIcon, clusterPoints } from '@/utils/mapPoints'

const { t } = useI18n()
const route = useRoute()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const { rowsPerPage, rowsPerPageOptions } = useResponsiveTable()
const pagination = ref({ page: 1, rowsPerPage: rowsPerPage.value })

const points = ref<MapPoint[]>([])
const loading = ref(false)
const error = ref('')
const busy = ref(false)

const columns = computed(() => [
  { name: 'name', label: t('mapPoints.name'), field: 'name', align: 'left' as const },
  { name: 'category', label: t('mapPoints.category'), field: 'category', align: 'left' as const },
  { name: 'distanceKm', label: t('mapPoints.distanceKm'), field: 'distanceKm', align: 'left' as const },
  { name: 'published', label: t('mapPoints.published'), field: 'isPublished', align: 'left' as const },
  { name: 'actions', label: t('common.actions'), field: 'id', align: 'right' as const },
])

const mapEl = ref<HTMLDivElement | null>(null)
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
 * Ikona markera w divIcon: nazwa `mdi-*` to ikona fontu MDI (panel ładuje go
 * globalnie w main.ts), każda inna wartość to emoji wpisane przez organizatora.
 */
const markIcon = (name: string): L.DivIcon =>
  L.divIcon({
    className: '',
    html: name.startsWith('mdi-')
      ? `<i class="mdi ${name}" style="font-size:28px;color:#35444C;filter:drop-shadow(0 1px 1px #fff)"></i>`
      : `<span style="font-size:26px;line-height:1">${escapeHtml(name)}</span>`,
    iconSize: [28, 28],
    iconAnchor: [14, 28],
    popupAnchor: [0, -24],
  })

const clusterIcon = (count: number): L.DivIcon =>
  L.divIcon({
    className: '',
    html: `<span style="display:flex;width:34px;height:34px;border-radius:50%;background:#516169;color:#fff;align-items:center;justify-content:center;font:600 14px/1 Poppins,sans-serif;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.4)">${count}</span>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  })

const addMarker = (point: MapPoint): void => {
  if (!markersLayer) return
  const description = point.description ? `<br>${escapeHtml(point.description)}` : ''
  L.marker([point.lat, point.lng], {
    icon: markIcon(point.icon || categoryIcon(point.category)),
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
      icon: markIcon(point.icon || categoryIcon(point.category)),
      title: point.name,
    }).bindPopup(`<strong>${escapeHtml(point.name)}</strong>${description}`)
    spiderLayer?.addLayer(marker)
    spiderLayer?.addLayer(
      L.polyline(
        [
          [lat, lng],
          [latlng.lat, latlng.lng],
        ],
        { color: '#516169', weight: 1, opacity: 0.7 },
      ),
    )
  })
}

/** Markery zawsze z bieżącej listy - jedno miejsce synchronizacji z tabelą. */
const syncMarkers = (): void => {
  if (!map || !markersLayer) return
  markersLayer.clearLayers()
  const currentMap = map
  const zoom = currentMap.getZoom()

  if (zoom >= CLUSTER_MAX_ZOOM) {
    for (const point of points.value) addMarker(point)
  } else {
    const clusters = clusterPoints(
      points.value,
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

  if (!fitted && points.value.length > 0) {
    fitted = true
    currentMap.fitBounds(
      L.latLngBounds(points.value.map((point) => [point.lat, point.lng] as [number, number])),
      { padding: [24, 24], maxZoom: CLUSTER_MAX_ZOOM },
    )
  }
}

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
    const result = await session.repos.mapPoints.list(pilgrimageId.value)
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    points.value = result.data
    syncMarkers()
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  if (mapEl.value) {
    map = L.map(mapEl.value, { zoomControl: false }).setView([52.23, 21.01], 10)
    L.control.zoom({ position: 'topright' }).addTo(map)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map)
    markersLayer = L.layerGroup().addTo(map)
    spiderLayer = L.layerGroup().addTo(map)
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

const categoryLabel = (point: MapPoint): string =>
  point.category ? t(`mapPoints.categories.${point.category}`) : t('mapPoints.categories.other')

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

useRefreshOnResume(() => {
  if (!formOpen.value) return fetchAll()
})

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
    const result = await session.repos.mapPoints.remove(target.id)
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
</script>

<template>
  <div class="q-layout-padding">
    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchAll" />
      </template>
    </q-banner>

    <q-banner v-if="!context.hasContext" dense class="bg-warning text-black q-mb-md">
      {{ t('context.missing') }}. {{ t('context.missingHint') }}
    </q-banner>

    <div class="map-sticky q-mb-md">
      <div ref="mapEl" class="map-canvas" data-testid="admin-mappoints-map" />
    </div>

    <p class="text-caption text-grey-7 q-mb-sm">{{ t('mapPoints.eventHint') }}</p>

    <q-table
      v-model:pagination="pagination"
      separator="horizontal"
      :rows="points"
      :columns="columns"
      row-key="id"
      :rows-per-page-options="rowsPerPageOptions"
      :loading="loading"
      data-testid="admin-mappoints-table"
      :no-data-label="t('mapPoints.empty')"
      @row-click="onRowClick"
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
            flat
            round
            icon="mdi-pencil"
            class="utd-touch"
            :aria-label="t('common.edit')"
            @click.stop="openEdit(props.row)"
          />
          <q-btn
            flat
            round
            icon="mdi-delete"
            color="negative"
            class="utd-touch"
            :aria-label="t('common.delete')"
            @click.stop="askDelete(props.row)"
          />
        </q-td>
      </template>
    </q-table>

    <div class="admin-actions-bar">
      <q-btn
        color="primary"
        no-caps
        icon="mdi-plus"
        :label="t('mapPoints.create')"
        class="admin-actions-bar__button"
        @click="openCreate"
      />
    </div>

    <MapPointFormDialog
      v-model="formOpen"
      :pilgrimage-id="pilgrimageId"
      :point="formTarget"
      @saved="fetchAll"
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
            @click="confirmDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
/* Główna akcja przyklejona do dołu, na telefonie pełna szerokość. */
.admin-actions-bar {
  position: sticky;
  bottom: 0;
  z-index: 5;
  background: var(--q-background);
  padding: 8px 0;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.admin-actions-bar__button {
  min-height: 44px;
}

@media (max-width: 599px) {
  .admin-actions-bar__button {
    width: 100%;
  }
}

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
  font-size: 24px;
}

/* CRUD i „Nowy punkt” mają min. 44x44 px. */
.utd-touch {
  min-width: 44px;
  min-height: 44px;
}
</style>
