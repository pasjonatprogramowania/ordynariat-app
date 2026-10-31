<script setup lang="ts">
/**
 * Mapa pielgrzymki - Leaflet + kafelki OpenStreetMap z atrybucją (ADR-0013).
 * Kafelki nie są cachowane (licencja OSM), współrzędne prywatnych punktów
 * nie opuszczają urządzenia poza żądaniem do API (ADR-0013 § 5).
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'
import { notifyLater } from '@/app/notifyLater'
import { mapPilgrimIcon } from '@/icon-set'
import { escapeHtml } from '@ordynariat/ui'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import { useUserPointsStore } from '@/stores/userPoints'

const { t, te } = useI18n()
const library = useLibraryStore()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const userPoints = useUserPointsStore()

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

const divIcon = (name: string, color: string, size = 28): L.DivIcon => {
  const path = mapPilgrimIcon(name)?.icon ?? ''
  return L.divIcon({
    className: '',
    html: `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="${color}" style="filter:drop-shadow(0 1px 1px #fff)"><path d="${path}"/></svg>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size],
    popupAnchor: [0, -size + 4],
  })
}

const categoryIcon = (category?: string): L.DivIcon =>
  divIcon(CATEGORY_ICONS[category ?? ''] ?? 'mdi-map-marker', '#35444C')

const eventIcon = (): L.DivIcon => divIcon('mdi-cross', '#516169')

const mapElement = ref<HTMLElement | null>(null)
const tab = ref<'route' | 'saved'>('route')
const pointDialog = ref(false)
const pointName = ref('')
const pendingLatLng = ref<[number, number] | null>(null)
const hiddenCategories = ref<string[]>([])
const panelHidden = ref(false)

let map: L.Map | null = null
/** Dopasowanie do punktów tylko raz - potem decyduje użytkownik. */
let fitted = false
const routeLayer = L.layerGroup()
const savedLayer = L.layerGroup()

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

const toggleCategory = (key: string): void => {
  hiddenCategories.value = hiddenCategories.value.includes(key)
    ? hiddenCategories.value.filter((item) => item !== key)
    : [...hiddenCategories.value, key]
}

const fitPoints = (points: { lat: number; lng: number }[]): void => {
  if (!map || !points.length) return
  map.fitBounds(L.latLngBounds(points.map((point) => [point.lat, point.lng] as [number, number])), {
    padding: [24, 24],
    maxZoom: 15,
  })
}

const fitAll = (): void => fitPoints(visiblePoints.value)

/** Zwijanie panelu pod mapą - CSS transition + przeliczenie rozmiaru Leafleta. */
const togglePanel = (): void => {
  panelHidden.value = !panelHidden.value
  window.setTimeout(() => map?.invalidateSize(), 320)
}

const mapHeight = computed(() => (panelHidden.value ? 'calc(100dvh - 300px)' : '320px'))

const navigationUrl = (lat: number, lng: number): string =>
  `https://www.openstreetmap.org/directions?to=${lat},${lng}`

/** Od tego zoomu pokazujemy pojedyncze ikony zamiast numerów skupisk. */
const CLUSTER_MAX_ZOOM = 15
/** Siatka na ekranie: punkty bliżej niż tyle pikseli dostają wspólny numer. */
const CLUSTER_GRID_PX = 44

const clusterIcon = (count: number): L.DivIcon =>
  L.divIcon({
    className: '',
    html: `<span style="display:flex;width:34px;height:34px;border-radius:50%;background:#35444C;color:#fff;align-items:center;justify-content:center;font:600 14px/1 Poppins,sans-serif;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.4)">${count}</span>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  })

interface MapMarker {
  lat: number
  lng: number
  icon: L.DivIcon
  popup: string
}

/** Punkty w jednym miejscu zastępuje numerem; ikony wracają po przybliżeniu. */
const addClusteredMarkers = (layer: L.LayerGroup, markers: MapMarker[]): void => {
  if (!map) return
  const zoom = map.getZoom()
  if (zoom >= CLUSTER_MAX_ZOOM) {
    for (const marker of markers) {
      layer.addLayer(L.marker([marker.lat, marker.lng], { icon: marker.icon }).bindPopup(marker.popup))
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
      layer.addLayer(L.marker([marker.lat, marker.lng], { icon: marker.icon }).bindPopup(marker.popup))
      continue
    }
    const lat = cell.reduce((sum, item) => sum + item.lat, 0) / cell.length
    const lng = cell.reduce((sum, item) => sum + item.lng, 0) / cell.length
    const cluster = L.marker([lat, lng], {
      icon: clusterIcon(cell.length),
      title: t('map.cluster', { count: cell.length }),
    })
    cluster.on('click', () => map?.setView([lat, lng], Math.min(zoom + 2, 18)))
    layer.addLayer(cluster)
  }
}

const draw = (): void => {
  if (!map) return
  routeLayer.clearLayers()
  savedLayer.clearLayers()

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
      const titles = group.map((event) => escapeHtml(event.title)).join('<br>')
      return {
        lat: first.lat as number,
        lng: first.lng as number,
        icon: eventIcon(),
        popup: `<strong>${titles}</strong><br>${escapeHtml(first.placeName ?? '')}<br><a href="${navigationUrl(first.lat as number, first.lng as number)}" target="_blank" rel="noopener">${escapeHtml(t('plan.navigate'))}</a>`,
      }
    }),
  )
  if (eventsByPlace.size > 1) {
    const routePoints = [...events]
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((e) => [e.lat as number, e.lng as number] as [number, number])
    routeLayer.addLayer(
      L.polyline(routePoints, {
        color: '#35444C',
        weight: 3,
        opacity: 0.7,
      }),
    )
  }

  addClusteredMarkers(
    savedLayer,
    visiblePoints.value.map((point) => ({
      lat: point.lat,
      lng: point.lng,
      icon: categoryIcon(point.category),
      popup: `<strong>${escapeHtml(point.name)}</strong><br>${escapeHtml(point.description ?? '')}<br><a href="${navigationUrl(point.lat, point.lng)}" target="_blank" rel="noopener">${escapeHtml(t('plan.navigate'))}</a>`,
    })),
  )

  map.removeLayer(routeLayer)
  map.removeLayer(savedLayer)
  map.addLayer(tab.value === 'route' ? routeLayer : savedLayer)
}

const locate = (): void => {
  if (!map || !navigator.geolocation) {
    notifyLater({ type: 'warning', message: t('map.locationError') })
    return
  }
  const currentMap = map
  navigator.geolocation.getCurrentPosition(
    (position) => {
      const here: [number, number] = [position.coords.latitude, position.coords.longitude]
      L.circleMarker(here, { radius: 8, color: '#35444C' })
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
    { timeout: 8000, maximumAge: 60000 },
  )
}

/** Klik na mapę zapisuje własny punkt (tylko po zalogowaniu - punkt jest prywatny). */
const onMapClick = (event: L.LeafletMouseEvent): void => {
  if (!session.isAuthenticated) {
    notifyLater({ type: 'warning', message: t('map.loginToSave') })
    return
  }
  pendingLatLng.value = [event.latlng.lat, event.latlng.lng]
  pointName.value = ''
  pointDialog.value = true
}

const savePoint = async (): Promise<void> => {
  const id = pilgrimage.active?.id
  const coords = pendingLatLng.value
  if (!id || !coords || !pointName.value.trim()) return
  const saved = await userPoints.add(id, pointName.value.trim(), coords[0], coords[1])
  notifyLater({
    type: saved ? 'positive' : 'negative',
    message: saved ? t('map.pointSaved') : t('map.pointError'),
  })
  pointDialog.value = false
}

/** Klik na liście pod mapą: wyśrodkuj punkt na mapie. */
const focusPoint = (point: { lat: number; lng: number }): void => {
  map?.setView([point.lat, point.lng], 15)
  mapElement.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

onMounted(() => {
  if (!mapElement.value) return
  map = L.map(mapElement.value, { zoomControl: false }).setView([52.2, 21.1], 10)
  L.control.zoom({ position: 'topright' }).addTo(map)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map)
  map.on('click', onMapClick)
  map.on('zoomend', draw)
  draw()
  if (visiblePoints.value.length) {
    fitted = true
    fitPoints(visiblePoints.value)
  }
})

watch(tab, draw)
watch(visiblePoints, (points) => {
  draw()
  // Dane ładują się asynchronicznie - dopasuj mapę, gdy punkty pojawią się
  // po raz pierwszy (inaczej start pokazuje cały świat).
  if (!fitted && points.length) {
    fitted = true
    fitPoints(points)
  }
})
onBeforeUnmount(() => map?.remove())
</script>

<template>
  <q-page padding>
    <div class="map-sticky">
      <div ref="mapElement" class="q-mb-sm" :style="{ height: mapHeight, transition: 'height 0.3s ease' }" />

      <div class="row items-center justify-between q-mb-sm q-gutter-sm">
        <q-btn
          outline
          color="primary"
          no-caps
          class="q-btn--action"
          :icon="panelHidden ? 'mdi-chevron-down' : 'mdi-chevron-up'"
          :label="panelHidden ? t('map.showPanel') : t('map.hidePanel')"
          @click="togglePanel"
        />
        <q-btn
          v-if="!panelHidden"
          outline
          color="primary"
          no-caps
          class="q-btn--action"
          icon="mdi-fit-to-page-outline"
          :label="t('map.fit')"
          :disable="!visiblePoints.length"
          @click="fitAll"
        />
      </div>
    </div>

    <template v-if="!panelHidden">
      <div class="row q-gutter-sm q-mb-sm">
        <q-chip
          color="primary"
          :outline="tab !== 'route'"
          :text-color="tab === 'route' ? 'white' : undefined"
          clickable
          @click="tab = 'route'"
        >
          {{ t('map.route') }}
        </q-chip>
        <q-chip
          color="primary"
          :outline="tab !== 'saved'"
          :text-color="tab === 'saved' ? 'white' : undefined"
          clickable
          @click="tab = 'saved'"
        >
          {{ t('map.saved', { count: library.mapPoints.length }) }}
        </q-chip>
        <q-chip color="primary" outline clickable icon="mdi-crosshairs-gps" @click="locate">
          {{ t('map.myLocation') }}
        </q-chip>
      </div>

      <q-scroll-area class="q-mb-sm" style="height: 56px" :aria-label="t('map.categoriesLabel')">
        <div class="row no-wrap items-center q-gutter-xs q-px-md">
          <q-chip
            v-for="category in categories"
            :key="category.key"
            clickable
            :outline="hiddenCategories.includes(category.key)"
            :color="hiddenCategories.includes(category.key) ? undefined : 'primary'"
            :text-color="hiddenCategories.includes(category.key) ? undefined : 'white'"
            :aria-pressed="!hiddenCategories.includes(category.key)"
            @click="toggleCategory(category.key)"
          >
            {{ category.label }} {{ category.count }}
          </q-chip>
        </div>
      </q-scroll-area>

      <p class="text-caption text-grey-7 q-mb-md">{{ t('map.tapToSave') }}</p>

      <h2 class="text-subtitle1 q-mb-sm">{{ t('map.attractions') }}</h2>
      <q-list bordered separator class="q-mb-md">
        <q-item v-for="point in visiblePoints" :key="point.id" clickable @click="focusPoint(point)">
          <q-item-section>
            <q-item-label>{{ point.name }}</q-item-label>
            <q-item-label caption>{{ point.description }}</q-item-label>
          </q-item-section>
          <q-item-section side>
            <div class="row items-center q-gutter-xs">
              <q-chip v-if="point.distanceKm != null" size="sm" outline>
                {{ point.distanceKm.toLocaleString('pl-PL') }} km
              </q-chip>
              <q-btn
                flat
                dense
                round
                icon="mdi-navigation"
                :href="navigationUrl(point.lat, point.lng)"
                target="_blank"
                rel="noopener"
                :aria-label="t('plan.navigate')"
                @click.stop
              />
              <q-btn
                flat
                dense
                round
                icon="mdi-chevron-right"
                :aria-label="t('map.showOnMap')"
                @click.stop="focusPoint(point)"
              />
            </div>
          </q-item-section>
        </q-item>
      </q-list>

      <q-btn
        flat
        color="primary"
        no-caps
        icon-right="mdi-arrow-right"
        :label="t('map.savedPoints')"
        :to="{ name: 'mapa-punkty' }"
      />
    </template>

    <q-dialog v-model="pointDialog">
      <q-card class="q-pa-md" style="min-width: 320px">
        <q-card-section class="text-h6">{{ t('map.addPoint') }}</q-card-section>
        <q-card-section>
          <q-input
            v-model="pointName"
            :label="t('map.pointName')"
            outlined
            autofocus
            @keyup.enter="savePoint"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="pointDialog = false" />
          <q-btn
            color="primary"
            no-caps
            :label="t('common.save')"
            :disable="!pointName.trim()"
            @click="savePoint"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-page>
</template>

<style scoped>
/* Dotyk: kontrolki zoomu Leafleta min. 44x44 px (AGENTS.md). */
:deep(.leaflet-control-zoom a) {
  width: 44px;
  height: 44px;
  line-height: 44px;
  font-size: 24px;
}
/* Mapa nie ucieka przy skrolowaniu listy (sticky w kontenerze QPage). */
.map-sticky {
  position: sticky;
  top: 0;
  z-index: 5;
  background: var(--q-background);
  padding-top: 4px;
  margin-bottom: 8px;
}
</style>
