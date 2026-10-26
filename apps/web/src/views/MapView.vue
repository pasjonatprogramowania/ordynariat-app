<script setup lang="ts">
/**
 * Mapa pielgrzymki - Leaflet + kafelki OpenStreetMap z atrybucją (ADR-0013).
 * Kafelki nie są cachowane (licencja OSM), współrzędne prywatnych punktów
 * nie opuszczają urządzenia poza żądaniem do API (ADR-0013 § 5).
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import markerIcon from 'leaflet/dist/images/marker-icon.png'
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png'
import markerShadow from 'leaflet/dist/images/marker-shadow.png'
import { notifyLater } from '@/app/notifyLater'
import { escapeHtml } from '@ordynariat/ui'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import { useUserPointsStore } from '@/stores/userPoints'

const { t } = useI18n()
const library = useLibraryStore()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const userPoints = useUserPointsStore()

L.Icon.Default.mergeOptions({
  iconUrl: markerIcon,
  iconRetinaUrl: markerIcon2x,
  shadowUrl: markerShadow,
})

const mapElement = ref<HTMLElement | null>(null)
const tab = ref<'route' | 'saved'>('route')
const pointDialog = ref(false)
const pointName = ref('')
const pendingLatLng = ref<[number, number] | null>(null)

let map: L.Map | null = null
const routeLayer = L.layerGroup()
const savedLayer = L.layerGroup()

const navigationUrl = (lat: number, lng: number): string =>
  `https://www.openstreetmap.org/directions?to=${lat},${lng}`

const draw = (): void => {
  if (!map) return
  routeLayer.clearLayers()
  savedLayer.clearLayers()

  const events = library.events.filter((event) => event.lat != null && event.lng != null)
  for (const event of events) {
    routeLayer.addLayer(
      L.marker([event.lat as number, event.lng as number]).bindPopup(
        `<strong>${escapeHtml(event.title)}</strong><br>${escapeHtml(event.placeName ?? '')}<br><a href="${navigationUrl(event.lat as number, event.lng as number)}" target="_blank" rel="noopener">${escapeHtml(t('plan.navigate'))}</a>`,
      ),
    )
  }
  if (events.length > 1) {
    routeLayer.addLayer(
      L.polyline(events.map((e) => [e.lat as number, e.lng as number]) as [number, number][], {
        color: '#35444C',
      }),
    )
  }

  for (const point of library.mapPoints) {
    savedLayer.addLayer(
      L.marker([point.lat, point.lng]).bindPopup(
        `<strong>${escapeHtml(point.name)}</strong><br>${escapeHtml(point.description ?? '')}<br><a href="${navigationUrl(point.lat, point.lng)}" target="_blank" rel="noopener">${escapeHtml(t('plan.navigate'))}</a>`,
      ),
    )
  }

  map.removeLayer(routeLayer)
  map.removeLayer(savedLayer)
  map.addLayer(tab.value === 'route' ? routeLayer : savedLayer)
}

const locate = (): void => {
  if (!map || !navigator.geolocation) return
  const currentMap = map
  navigator.geolocation.getCurrentPosition((position) => {
    const here: [number, number] = [position.coords.latitude, position.coords.longitude]
    L.circleMarker(here, { radius: 8, color: '#35444C' })
      .addTo(currentMap)
      .bindPopup(t('map.myLocation'))
      .openPopup()
    currentMap.setView(here, 13)
  })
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

onMounted(() => {
  if (!mapElement.value) return
  map = L.map(mapElement.value, { zoomControl: false }).setView([52.2, 21.1], 10)
  L.control.zoom({ position: 'topright' }).addTo(map)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map)
  map.on('click', onMapClick)
  draw()
})

watch(tab, draw)
watch(() => library.mapPoints, draw, { deep: true })
onBeforeUnmount(() => map?.remove())
</script>

<template>
  <q-page padding>
    <h1 class="text-h5 q-mb-md">{{ t('map.title') }}</h1>

    <div class="row q-gutter-sm q-mb-md">
      <q-chip
        :color="tab === 'route' ? 'primary' : undefined"
        text-color="white"
        clickable
        @click="tab = 'route'"
      >
        {{ t('map.route') }}
      </q-chip>
      <q-chip
        :color="tab === 'saved' ? 'primary' : undefined"
        text-color="white"
        clickable
        @click="tab = 'saved'"
      >
        {{ t('map.saved', { count: library.mapPoints.length }) }}
      </q-chip>
      <q-chip outline clickable icon="mdi-crosshairs-gps" @click="locate">
        {{ t('map.myLocation') }}
      </q-chip>
    </div>

    <div ref="mapElement" class="q-mb-md" style="height: 320px" />
    <p class="text-caption text-grey-7 q-mb-md">{{ t('map.tapToSave') }}</p>

    <h2 class="text-subtitle1 q-mb-sm">{{ t('map.attractions') }}</h2>
    <q-list bordered class="q-mb-md">
      <q-item v-for="point in library.mapPoints" :key="point.id">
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
