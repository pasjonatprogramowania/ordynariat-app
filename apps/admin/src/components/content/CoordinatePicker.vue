<script setup lang="ts">
/**
 * Wybór współrzędnych na mapie (E3-10): jeden przeciągalny marker,
 * kliknięcie ustawia lat/lng, pola liczbowe działają dwukierunkowo.
 * Lokalizacja przeglądarki nigdy nie trafia na serwer.
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import L from 'leaflet'
import type { Map as LeafletMap, Marker } from 'leaflet'
import 'leaflet/dist/leaflet.css'

const { t } = useI18n()

const props = defineProps<{ modelValue: { lat: number; lng: number } }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: { lat: number; lng: number }): void }>()

const mapEl = ref<HTMLDivElement | null>(null)
let map: LeafletMap | null = null
let marker: Marker | null = null

const latText = ref(String(props.modelValue.lat))
const lngText = ref(String(props.modelValue.lng))
const geoError = ref('')

/** Marker zawsze pokazuje bieżącą wartość - jedno miejsce synchronizacji. */
const syncMarker = (lat: number, lng: number): void => {
  if (marker) marker.setLatLng([lat, lng])
  else if (map) {
    // Przeciągnięcie markera zapisuje współrzędne w formularzu.
    marker = L.marker([lat, lng], { draggable: true })
    marker.on('dragend', () => {
      const pos = marker?.getLatLng()
      if (pos) emit('update:modelValue', { lat: pos.lat, lng: pos.lng })
    })
    marker.addTo(map)
  }
  map?.setView([lat, lng], map.getZoom() || 13)
}

onMounted(() => {
  if (!mapEl.value) return
  map = L.map(mapEl.value).setView([props.modelValue.lat, props.modelValue.lng], 13)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map)
  syncMarker(props.modelValue.lat, props.modelValue.lng)
  // Kliknięcie na mapie przestawia marker i formularz.
  map.on('click', (e: { latlng: { lat: number; lng: number } }) => {
    emit('update:modelValue', { lat: e.latlng.lat, lng: e.latlng.lng })
  })
})

onBeforeUnmount(() => {
  map?.remove()
  map = null
  marker = null
})

// Zmiana z zewnątrz (formularz, geolokalizacja) przesuwa marker.
watch(
  () => props.modelValue,
  (value) => {
    latText.value = String(value.lat)
    lngText.value = String(value.lng)
    if (map) syncMarker(value.lat, value.lng)
  },
)

const applyInputs = (): void => {
  const lat = Number(latText.value.replace(',', '.'))
  const lng = Number(lngText.value.replace(',', '.'))
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return
  emit('update:modelValue', { lat, lng })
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
  )
}
</script>

<template>
  <div>
    <div ref="mapEl" data-testid="admin-mappoint-picker" style="height: 280px" />
    <p class="text-caption q-mt-xs">{{ t('mapPoints.picker') }}</p>
    <div class="row q-col-gutter-sm">
      <div class="col-6">
        <q-input
          v-model="latText"
          type="number"
          step="any"
          :label="t('mapPoints.lat')"
          outlined
          dense
          @change="applyInputs"
        />
      </div>
      <div class="col-6">
        <q-input
          v-model="lngText"
          type="number"
          step="any"
          :label="t('mapPoints.lng')"
          outlined
          dense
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
