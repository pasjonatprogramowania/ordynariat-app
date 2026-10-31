<script setup lang="ts">
/**
 * Korzeń aplikacji pielgrzyma: szkielet, nawigacja, wybór pielgrzymki i stan sieci.
 * Warstwa danych (Pinia, api-client, kolejka) ładuje się po pierwszym renderze,
 * żeby bootstrap nie blokował głównego wątku (P-09).
 */
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { notifyLater } from '@/app/notifyLater'
import AppShell from '@ordynariat/ui/AppShell.vue'
import NetworkStatusBar from '@/app/components/NetworkStatusBar.vue'
import { useUpdatePrompt } from '@/app/composables/useUpdatePrompt'

/** Nawigacja i wybór pielgrzymki poza krytyczną ścieżką startu (P-09). */
const PilgrimageSelect = defineAsyncComponent(() => import('@/app/components/PilgrimageSelect.vue'))
const NavDrawer = defineAsyncComponent(() => import('@/app/components/NavDrawer.vue'))
const BottomNav = defineAsyncComponent(() => import('@/app/components/BottomNav.vue'))
const UpdatePromptBar = defineAsyncComponent(() => import('@/app/components/UpdatePromptBar.vue'))
const OfflineQueueBanner = defineAsyncComponent(() => import('@/app/components/OfflineQueueBanner.vue'))

const { t } = useI18n()
const route = useRoute()
const lastUpdatedAt = ref<string | null>(null)
let disposeAppData: (() => void) | undefined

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

const refreshApp = () => void applyUpdate()

onMounted(() => {
  void import('@/app/appData').then(({ initAppData }) => {
    disposeAppData = initAppData((value) => {
      lastUpdatedAt.value = value
    })
  })
})
onUnmounted(() => {
  disposeAppData?.()
})

// Jednorazowy komunikat "gotowe offline" - nie wraca po każdym starcie.
watch(offlineReady, (ready) => {
  if (!ready) return
  notifyLater({ message: t('pwa.offlineReady'), icon: 'mdi-cloud-check-outline', timeout: 4000 })
  dismissOfflineReady()
})
</script>

<template>
  <AppShell :title="title">
    <template #status>
      <NetworkStatusBar :last-updated-at="lastUpdatedAt" />
    </template>

    <template #actions>
      <q-btn flat dense round icon="mdi-cog" :aria-label="t('nav.settings')" :to="{ name: 'ustawienia' }" />
    </template>

    <template #drawer>
      <PilgrimageSelect />
      <q-separator />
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
