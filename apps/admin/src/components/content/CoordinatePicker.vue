<script setup lang="ts">
/**
 * Wybór współrzędnych na mapie (E3-10): jeden przeciągalny marker,
 * kliknięcie ustawia lat/lng, pola liczbowe działają dwukierunkowo.
 * Współrzędne mogą być puste - wtedy marker jest ukryty.
 * Lokalizacja przeglądarki nigdy nie trafia na serwer.
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import L from 'leaflet'
import type { DivIcon, Map as LeafletMap, Marker } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { MAP_GEOLOCATION_OPTIONS, OSM_ATTRIBUTION, OSM_TILE_URL } from '@ordynariat/shared'
import { markerHtml } from '@/utils/mapPoints'

type Coords = { lat: number | null; lng: number | null }

const { t } = useI18n()

const props = defineProps<{ modelValue: Coords; icon?: string; category?: string }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: Coords): void }>()

/** Ta sama ikonka co na mapie panelu (nie domyślny niebieski marker Leafleta). */
const pickIcon = (): DivIcon =>
  L.divIcon({
    className: '',
    html: markerHtml(props.icon, props.category),
    iconSize: [28, 28],
    iconAnchor: [14, 28],
  })

/** Środek podglądu, gdy punkt nie ma jeszcze współrzędnych (Polska). */
const FALLBACK_CENTER: [number, number] = [52.23, 21.01]

const mapEl = ref<HTMLDivElement | null>(null)
let map: LeafletMap | null = null
let marker: Marker | null = null
let resizeTimer: number | undefined

const latText = ref(props.modelValue.lat === null ? '' : String(props.modelValue.lat))
const lngText = ref(props.modelValue.lng === null ? '' : String(props.modelValue.lng))
const geoError = ref('')

const hasCoords = (lat: number | null, lng: number | null): boolean =>
  lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)

/** Marker zawsze pokazuje bieżącą wartość - jedno miejsce synchronizacji. */
const syncMarker = (lat: number | null, lng: number | null): void => {
  if (!map) return
  if (lat === null || lng === null) {
    if (marker) {
      marker.remove()
      marker = null
    }
    return
  }
  if (marker) {
    marker.setLatLng([lat, lng])
    marker.setIcon(pickIcon())
  } else {
    // Przeciągnięcie markera zapisuje współrzędne w formularzu.
    marker = L.marker([lat, lng], { draggable: true, icon: pickIcon() })
    marker.on('dragend', () => {
      const pos = marker?.getLatLng()
      if (pos) emit('update:modelValue', { lat: pos.lat, lng: pos.lng })
    })
    marker.addTo(map)
  }
  map.setView([lat, lng], map.getZoom() || 13)
}

onMounted(() => {
  if (!mapEl.value) return
  const withCoords = hasCoords(props.modelValue.lat, props.modelValue.lng)
  map = L.map(mapEl.value).setView(
    withCoords ? [props.modelValue.lat as number, props.modelValue.lng as number] : FALLBACK_CENTER,
    withCoords ? 13 : 6,
  )
  L.tileLayer(OSM_TILE_URL, {
    attribution: OSM_ATTRIBUTION,
  }).addTo(map)
  syncMarker(props.modelValue.lat, props.modelValue.lng)
  // Kliknięcie na mapie przestawia marker i formularz.
  map.on('click', (e: { latlng: { lat: number; lng: number } }) => {
    emit('update:modelValue', { lat: e.latlng.lat, lng: e.latlng.lng })
  })
  // Dialog i rozwijana sekcja animują wysokość - po animacji mapa musi przeliczyć rozmiar.
  resizeTimer = window.setTimeout(() => map?.invalidateSize(), 300)
})

onBeforeUnmount(() => {
  if (resizeTimer !== undefined) window.clearTimeout(resizeTimer)
  map?.remove()
  map = null
  marker = null
})

// Zmiana z zewnątrz (formularz, geolokalizacja) przesuwa marker.
watch(
  () => props.modelValue,
  (value) => {
    latText.value = value.lat === null ? '' : String(value.lat)
    lngText.value = value.lng === null ? '' : String(value.lng)
    syncMarker(value.lat, value.lng)
  },
)

// Zmiana ikonki w formularzu odświeża marker na podglądzie.
watch(
  () => [props.icon, props.category] as const,
  () => {
    marker?.setIcon(pickIcon())
  },
)

const parseCoord = (text: string): number | null => {
  const trimmed = text.trim().replace(',', '.')
  if (!trimmed) return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : null
}

const applyInputs = (): void => {
  emit('update:modelValue', { lat: parseCoord(latText.value), lng: parseCoord(lngText.value) })
}

/** Geolokalizacja tylko do podglądu - odmowa pokazuje komunikat, nie błąd. */
const useMyLocation = (): void => {
  geoError.value = ''
  if (!navigator.geolocation) {
    geoError.value = t('mapPoints.locationDenied')
    return
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => emit('update:modelValue', { lat: pos.coords.latitude, lng: pos.coords.longitude }),
    () => {
      geoError.value = t('mapPoints.locationDenied')
    },
    MAP_GEOLOCATION_OPTIONS,
  )
}
</script>

<template>
  <div>
    <div ref="mapEl" class="coordinate-picker__map" data-testid="admin-mappoint-picker" />
    <p class="text-caption q-mt-xs">{{ t('mapPoints.picker') }}</p>
    <div class="row q-col-gutter-md">
      <div class="col-12 col-sm-6">
        <q-input
          v-model="latText"
          type="number"
          step="any"
          :label="t('mapPoints.lat')"
          outlined
          stack-label
          @change="applyInputs"
        />
      </div>
      <div class="col-12 col-sm-6">
        <q-input
          v-model="lngText"
          type="number"
          step="any"
          :label="t('mapPoints.lng')"
          outlined
          stack-label
          @change="applyInputs"
        />
      </div>
    </div>
    <q-btn
      flat
      no-caps
      color="primary"
      :label="t('mapPoints.useMyLocation')"
      class="q-mt-sm"
      @click="useMyLocation"
    />
    <div v-if="geoError" class="text-negative text-caption q-mt-xs">{{ geoError }}</div>
  </div>
</template>

<style scoped>
.coordinate-picker__map {
  height: 300px;
  width: 100%;
  border-radius: 12px;
  overflow: hidden;
}

/* Dotyk: kontrolki zoomu Leafleta min. 44x44 px (AGENTS.md § 14). */
:deep(.leaflet-control-zoom a) {
  width: 44px;
  height: 44px;
  line-height: 44px;
  font-size: var(--fs-lg);
}
</style>
