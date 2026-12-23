<script setup lang="ts">
/**
 * Korzeń aplikacji pielgrzyma: szkielet, nawigacja, wybór pielgrzymki i stan sieci.
 * Warstwa danych (Pinia, api-client, kolejka) ładuje się po pierwszym renderze,
 * żeby bootstrap nie blokował głównego wątku (P-09).
 */
import { MotionConfig } from 'motion-v'
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { notifyLater } from '@/app/notifyLater'
import { closeTopQuasarOverlay, installCordovaBackButton } from '@/app/backButton'
import AppShell from '@ordynariat/ui/AppShell.vue'
import { MOTION_REDUCED_MOTION } from '@ordynariat/ui/motion'
import NavDrawer from '@/app/components/NavDrawer.vue'
import NetworkStatusBar from '@/app/components/NetworkStatusBar.vue'
import { useUpdatePrompt } from '@/app/composables/useUpdatePrompt'

/** Nawigacja i wybór pielgrzymki poza krytyczną ścieżką startu (P-09). */
const PilgrimageSelect = defineAsyncComponent(() => import('@/app/components/PilgrimageSelect.vue'))
const BottomNav = defineAsyncComponent(() => import('@/app/components/BottomNav.vue'))
const OfflineQueueBanner = defineAsyncComponent(() => import('@/app/components/OfflineQueueBanner.vue'))
// Mini-pasek mszy (#617) - leniwie, żeby store odtwarzacza nie wchodził do initial JS.
const LiveMassMiniBar = defineAsyncComponent(() => import('@/components/LiveMassMiniBar.vue'))

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const lastUpdatedAt = ref<string | null>(null)
const staleData = ref(false)
const drawerOpen = ref(false)
let disposeAppData: (() => void) | undefined
let disposeBackButton: (() => void) | undefined

const { offlineReady, dismissOfflineReady } = useUpdatePrompt()

const inChat = computed(() => route.name === 'chat' || route.name === 'chat-room')
/** Zamknięty panel zabiera swój przycisk: fokus przechodzi na następny panel albo na treść. */
const keepFocus = async (event: MouseEvent): Promise<void> => {
  const stack = event.currentTarget as HTMLElement
  await nextTick()
  if ((event.target as Node).isConnected || document.activeElement !== document.body) return
  const next = stack.querySelector('button') ?? document.getElementById('main-content')
  next?.focus({ preventScroll: true })
}

const title = computed(() => {
  const name = route.name as string | undefined
  if (name === 'plan' || name === 'plan-event') return t('plan.title')
  if (name === 'modlitwy' || name === 'modlitwa') return t('prayer.title')
  if (name === 'spiewnik' || name === 'utwor') return t('songbook.title')
  if (name === 'mapa' || name === 'mapa-punkty') return t('map.title')
  if (name === 'chat' || name === 'chat-room') return t('chat.title')
  if (name === 'kontakt') return t('contact.title')
  if (name === 'aktualnosci') return t('news.title')
  if (name === 'dokumenty') return t('documents.title')
  if (name === 'nagrania') return t('recordings.title')
  if (name === 'dysk') return t('driveLinks.title')
  if (name === 'msza') return t('liveMass.title')
  if (name === 'opinia-anonimowa') return t('feedback.title')
  if (name === 'ustawienia') return t('settings.title')
  if (name === 'zainstaluj') return t('install.title')
  if (name === 'logowanie' || name === 'logowanie-kod') return t('auth.title')
  if (name === 'nie-znaleziono') return t('notFound.title')
  return t('common.appTitle')
})

onMounted(() => {
  // Android Back: najpierw szuflada/dialog, potem historia, na końcu wyjście.
  disposeBackButton = installCordovaBackButton({
    closeTopOverlay: () => {
      if (drawerOpen.value) {
        drawerOpen.value = false
        return true
      }
      return closeTopQuasarOverlay()
    },
    canGoBack: () => Boolean(router.options.history.state.back),
    goBack: () => router.back(),
    exitApp: () => {
      const cordovaNavigator = navigator as Navigator & { app?: { exitApp?: () => void } }
      cordovaNavigator.app?.exitApp?.()
    },
  })
  void import('@/app/appData').then(({ initAppData }) => {
    disposeAppData = initAppData((value, stale) => {
      lastUpdatedAt.value = value
      staleData.value = stale
    })
  })
})
onUnmounted(() => {
  disposeBackButton?.()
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
  <MotionConfig :reduced-motion="MOTION_REDUCED_MOTION">
    <AppShell
      v-model:drawer-open="drawerOpen"
      :title="title"
      :title-test-id="route.name === 'plan' ? 'plan-title' : undefined"
    >
      <template #status>
        <NetworkStatusBar :last-updated-at="lastUpdatedAt" :stale="staleData" />
      </template>

      <template #actions>
        <q-btn flat round icon="mdi-cog" :aria-label="t('nav.settings')" :to="{ name: 'ustawienia' }" />
      </template>

      <template #drawer>
        <PilgrimageSelect />
        <q-separator />
        <NavDrawer />
      </template>

      <template #bottom-nav>
        <BottomNav />
      </template>

      <!-- W czacie komunikaty leżą nad ekranem i nie przesuwają rozmowy (#763). -->
      <div :class="{ 'floating-notices': inChat }">
        <div class="floating-notices__stack" @click="keepFocus">
          <OfflineQueueBanner :floating="inChat" />
          <div id="chat-notices" />
        </div>
      </div>
      <LiveMassMiniBar />
      <router-view />
    </AppShell>
  </MotionConfig>
</template>

<style scoped>
.floating-notices {
  position: relative;
  z-index: 50;
  flex: none;
  height: 0;
}

/* Odstępy między panelami przepuszczają dotyk do czatu pod spodem. */
.floating-notices > .floating-notices__stack {
  position: absolute;
  inset: 0 0 auto;
  max-height: 70dvh;
  overflow-y: auto;
  pointer-events: none;
}

.floating-notices :deep(.q-banner) {
  pointer-events: auto;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
}
</style>
