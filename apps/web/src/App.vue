<script setup lang="ts">
/**
 * Korzeń aplikacji pielgrzyma: szkielet, nawigacja, wybór pielgrzymki i stan sieci.
 * Treści ładują się tu centralnie (pielgrzymki → treści → dane prywatne),
 * żeby widoki tylko czytały ze store'ów (stale-while-revalidate, ADR-0005 § 3).
 */
import { computed, defineAsyncComponent, onMounted, onUnmounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import AppShell from '@ordynariat/ui/AppShell.vue'
import NetworkStatusBar from '@/app/components/NetworkStatusBar.vue'
import { useUpdatePrompt } from '@/app/composables/useUpdatePrompt'
import { writeQueue } from '@/app/queue'
import { useFavoritesStore } from '@/stores/favorites'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import { useUserPointsStore } from '@/stores/userPoints'

/** Nawigacja i wybór pielgrzymki poza krytyczną ścieżką startu (P-09). */
const PilgrimageSelect = defineAsyncComponent(() => import('@/app/components/PilgrimageSelect.vue'))
const NavDrawer = defineAsyncComponent(() => import('@/app/components/NavDrawer.vue'))
const BottomNav = defineAsyncComponent(() => import('@/app/components/BottomNav.vue'))
const UpdatePromptBar = defineAsyncComponent(() => import('@/app/components/UpdatePromptBar.vue'))
const OfflineQueueBanner = defineAsyncComponent(() => import('@/app/components/OfflineQueueBanner.vue'))

const { t } = useI18n()
const route = useRoute()
const session = useSessionStore()
const pilgrimage = usePilgrimageStore()
const library = useLibraryStore()
const favorites = useFavoritesStore()
const userPoints = useUserPointsStore()

const {
  visible: updateVisible,
  offlineReady,
  update: applyUpdate,
  dismiss: dismissUpdate,
  dismissOfflineReady,
} = useUpdatePrompt()

const title = computed(() => {
  const name = route.name as string | undefined
  if (name === 'plan' || name === 'plan-event') return t('plan.title')
  if (name === 'modlitwy' || name === 'modlitwa') return t('prayer.title')
  if (name === 'spiewnik' || name === 'utwor') return t('songbook.title')
  if (name === 'mapa' || name === 'mapa-punkty') return t('map.title')
  if (name === 'kontakt') return t('contact.title')
  return t('common.appTitle')
})

/** Treści wybranej pielgrzymki + dane prywatne (tylko po zalogowaniu). */
const loadAll = async (): Promise<void> => {
  await pilgrimage.load()
  const activeId = pilgrimage.active?.id
  if (!activeId) return
  await library.load(activeId)
  if (session.isAuthenticated) {
    await Promise.all([favorites.load(activeId), userPoints.load(activeId)])
  }
}

const retryPendingWrites = () => {
  if (navigator.onLine) void writeQueue.flush().catch(() => undefined)
}
const refreshApp = () => void applyUpdate()
const onReconnect = () => {
  retryPendingWrites()
  void loadAll()
}

onMounted(() => {
  window.addEventListener('online', onReconnect)
  void loadAll()
  retryPendingWrites()
})
onUnmounted(() => {
  window.removeEventListener('online', onReconnect)
})

// Jednorazowy komunikat „gotowe offline" - nie wraca po każdym starcie.
watch(offlineReady, (ready) => {
  if (!ready) return
  Notify.create({ message: t('pwa.offlineReady'), icon: 'mdi-cloud-check-outline', timeout: 4000 })
  dismissOfflineReady()
})

// Wylogowanie (także przez 401) nie zostawia danych osobowych w kolejce.
watch(
  () => session.isAuthenticated,
  (authenticated) => {
    if (authenticated) return
    void writeQueue.clear().catch(() => undefined)
    try {
      sessionStorage.removeItem('ordynariat:signup:draft')
    } catch {
      /* ignore */
    }
  },
)

// Zmiana pielgrzymki przeładowuje treści (cache czyści store).
watch(
  () => pilgrimage.activeId,
  (id) => {
    if (id) void library.load(id)
  },
)
</script>

<template>
  <AppShell :title="title">
    <template #status>
      <NetworkStatusBar :last-updated-at="library.lastUpdatedAt" />
    </template>

    <template #actions>
      <PilgrimageSelect />
      <q-btn flat dense round icon="mdi-cog" :aria-label="t('nav.settings')" :to="{ name: 'ustawienia' }" />
    </template>

    <template #drawer>
      <NavDrawer />
    </template>

    <template #bottom-nav>
      <BottomNav />
    </template>

    <UpdatePromptBar :visible="updateVisible" @update="refreshApp" @later="dismissUpdate" />
    <OfflineQueueBanner />
    <router-view />
  </AppShell>
</template>
