<template>
<h1 class="page-title">Mapa Pielgrzymki</h1>
<div class="chip-row tabs">
<button class="chip" :class="{ on: tab === 'trasa' }" @click="tab = 'trasa'">Trasa</button>
<button class="chip" :class="{ on: tab === 'zapisane' }" @click="tab = 'zapisane'">Zapisane ({{ lib.points.length }})</button>
<button class="chip" @click="locate"><span class="material-symbols-outlined">my_location</span></button>
</div>
<div ref="mapEl" class="map"></div>
<h2>Atrakcje w okolicy</h2>
<div class="list">
<div v-for="p in lib.points" :key="p.id" class="list-item">
<div class="item-head"><h3 class="item-title">{{ p.title }}</h3><span v-if="p.dist" class="tag">{{ p.dist }}</span></div>
<p class="item-sub">{{ p.desc }}</p>
<div class="chip-row">
<a class="btn-link" target="_blank" rel="noopener" :href="nav(p)"><span class="material-symbols-outlined">navigation</span>Nawiguj</a>
<button class="btn-link danger" @click="lib.removePoint(p.id)"><span class="material-symbols-outlined">delete</span>Usuń</button>
</div>
</div>
</div>
<router-link to="/mapa/punkty" class="back-link">Lista dodanych punktów<span class="material-symbols-outlined">arrow_forward</span></router-link>
</template>
<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import iconUrl from 'leaflet/dist/images/marker-icon.png'
import iconRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png'
import shadowUrl from 'leaflet/dist/images/marker-shadow.png'
import { useLibraryStore } from '../stores/library.js'

L.Icon.Default.mergeOptions({ iconUrl, iconRetinaUrl, shadowUrl })

const lib = useLibraryStore()
const mapEl = ref(null)
const tab = ref('trasa')
let map = null
let routeLayer = null
let savedLayer = null

const nav = (p) => `https://www.openstreetmap.org/directions?to=${p.lat},${p.lng}`
const routePoints = () =>
  (lib.plan ?? []).flatMap((d) => d.events).filter((e) => e.lat && e.lng)

const popup = (title, desc, extra = '') =>
  `<b>${title}</b>${desc ? `<br>${desc}` : ''}${extra}`

const draw = () => {
  if (!map) return
  routeLayer.clearLayers()
  savedLayer.clearLayers()
  const rp = routePoints()
  rp.forEach((e) =>
    routeLayer.addLayer(
      L.marker([e.lat, e.lng]).bindPopup(
        popup(e.title, `${e.time} · ${e.place}`, `<br><a href="${nav(e)}" target="_blank" rel="noopener">Nawiguj</a> · <button data-save="${e.id}">Zapisz punkt</button>`),
      ),
    ),
  )
  if (rp.length > 1) routeLayer.addLayer(L.polyline(rp.map((e) => [e.lat, e.lng]), { color: '#35444c' }))
  lib.points.forEach((p) =>
    savedLayer.addLayer(
      L.marker([p.lat, p.lng]).bindPopup(
        popup(p.title, p.desc, `<br><a href="${nav(p)}" target="_blank" rel="noopener">Nawiguj</a>`),
      ),
    ),
  )
  map.removeLayer(routeLayer)
  map.removeLayer(savedLayer)
  map.addLayer(tab.value === 'trasa' ? routeLayer : savedLayer)
}

onMounted(() => {
  lib.ensurePlan()
  map = L.map(mapEl.value, { zoomControl: false }).setView([52.2, 21.1], 10)
  L.control.zoom({ position: 'topright' }).addTo(map)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map)
  routeLayer = L.layerGroup()
  savedLayer = L.layerGroup()
  draw()
  map.on('popupopen', (ev) => {
    const btn = ev.popup.getElement()?.querySelector('[data-save]')
    if (btn)
      btn.onclick = () => {
        const e = routePoints().find((x) => x.id === btn.dataset.save)
        if (e) lib.savePoint({ id: e.id, title: e.title, lat: e.lat, lng: e.lng, desc: e.place })
      }
  })
})

const locate = () => {
  if (!navigator.geolocation || !map) return
  navigator.geolocation.getCurrentPosition((pos) => {
    const at = [pos.coords.latitude, pos.coords.longitude]
    L.circleMarker(at, { radius: 8, color: '#35444c' }).addTo(map).bindPopup('Twoja lokalizacja').openPopup()
    map.setView(at, 13)
  })
}

watch(tab, draw)
watch(() => lib.points, draw, { deep: true })
onBeforeUnmount(() => map?.remove())
</script>
<style>
h3.item-title { font-size: 20px; line-height: 28px; font-weight: 600; margin: 0; }
.tabs { align-items: center; margin-bottom: 12px; }
.tabs .chip { cursor: pointer; border: 1px solid var(--outline-variant); }
.tabs .chip.on { background: var(--primary-container); color: #fff; }
.tabs .material-symbols-outlined { font-size: 16px; vertical-align: -3px; }
</style>
