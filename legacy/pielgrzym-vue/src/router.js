import { createRouter, createWebHashHistory } from 'vue-router'
import PlanView from './views/PlanView.vue'
import EventView from './views/EventView.vue'
import PrayerView from './views/PrayerView.vue'
import PrayerDetailView from './views/PrayerDetailView.vue'
import SongbookView from './views/SongbookView.vue'
import SongView from './views/SongView.vue'
import MapView from './views/MapView.vue'
import SavedPointsView from './views/SavedPointsView.vue'
import ContactView from './views/ContactView.vue'
import InfoView from './views/InfoView.vue'
const routes = [
  { path: '/', redirect: '/plan' },
  { path: '/plan', component: PlanView },
  { path: '/plan/:id', component: EventView, props: true },
  { path: '/modlitwa', component: PrayerView },
  { path: '/modlitwa/:id', component: PrayerDetailView, props: true },
  // Zakładka Duch to ta sama Strefa Ducha pod własnym adresem (osobny stan active).
  { path: '/duch', component: PrayerView, meta: { title: 'Strefa Ducha' } },
  { path: '/spiewnik', component: SongbookView },
  { path: '/spiewnik/:id', component: SongView, props: true },
  { path: '/mapa', component: MapView },
  { path: '/mapa/punkty', component: SavedPointsView },
  { path: '/kontakt', component: ContactView },
  { path: '/profil', component: InfoView, meta: { title: 'Profil Pielgrzyma' } },
  { path: '/aktualnosci', component: InfoView, meta: { title: 'Aktualności' } },
  { path: '/dokumenty', component: InfoView, meta: { title: 'Dokumenty' } },
  { path: '/ustawienia', component: InfoView, meta: { title: 'Ustawienia' } },
]
export default createRouter({ history: createWebHashHistory(), routes })
