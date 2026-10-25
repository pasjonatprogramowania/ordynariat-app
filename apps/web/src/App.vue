<script setup lang="ts">
/**
 * Korzeń aplikacji pielgrzyma: szkielet, nawigacja, wybór pielgrzymki i stan sieci.
 * Treści ładują się tu centralnie (pielgrzymki → treści → dane prywatne),
 * żeby widoki tylko czytały ze store'ów (stale-while-revalidate, ADR-0005 § 3).
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { Notify } from 'quasar'
import AppShell from '@ordynariat/ui/AppShell.vue'
import OfflineQueueBanner from '@/app/components/OfflineQueueBanner.vue'
import UpdatePromptBar from '@/app/components/UpdatePromptBar.vue'
import { useUpdatePrompt } from '@/app/composables/useUpdatePrompt'
import { writeQueue } from '@/app/queue'
import { useFavoritesStore } from '@/stores/favorites'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import { useUserPointsStore } from '@/stores/userPoints'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const pilgrimage = usePilgrimageStore()
const library = useLibraryStore()
const favorites = useFavoritesStore()
const userPoints = useUserPointsStore()

const online = ref(navigator.onLine)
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

const setOnline = () => (online.value = navigator.onLine)
const retryPendingWrites = () => {
  if (navigator.onLine) void writeQueue.flush().catch(() => undefined)
}
const refreshApp = () => void applyUpdate()
const logout = () => {
  session.logout()
  void router.push({ name: 'plan' })
}

onMounted(() => {
  window.addEventListener('online', setOnline)
  window.addEventListener('offline', setOnline)
  window.addEventListener('online', retryPendingWrites)
  void loadAll()
  retryPendingWrites()
})
onUnmounted(() => {
  window.removeEventListener('online', setOnline)
  window.removeEventListener('offline', setOnline)
  window.removeEventListener('online', retryPendingWrites)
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
  <AppShell :title="title" :offline="!online">
    <template #actions>
      <q-select
        :model-value="pilgrimage.activeId"
        :options="pilgrimage.pilgrimages.map((p) => ({ label: p.name, value: p.id }))"
        emit-value
        map-options
        dense
        borderless
        :aria-label="t('pilgrimage.choose')"
        style="max-width: 180px"
        @update:model-value="(id) => pilgrimage.select(String(id))"
      />
      <q-btn flat dense round icon="mdi-cog" :aria-label="t('nav.settings')" :to="{ name: 'ustawienia' }" />
    </template>

    <template #drawer>
      <q-list>
        <q-item clickable :to="{ name: 'moje-konto' }">
          <q-item-section avatar><q-icon name="mdi-account-circle" /></q-item-section>
          <q-item-section>{{ t('nav.profile') }}</q-item-section>
        </q-item>
        <q-item clickable :to="{ name: 'aktualnosci' }">
          <q-item-section avatar><q-icon name="mdi-bullhorn" /></q-item-section>
          <q-item-section>{{ t('nav.news') }}</q-item-section>
        </q-item>
        <q-item clickable :to="{ name: 'dokumenty' }">
          <q-item-section avatar><q-icon name="mdi-file-document-outline" /></q-item-section>
          <q-item-section>{{ t('nav.documents') }}</q-item-section>
        </q-item>
        <q-item clickable :to="{ name: 'kontakt' }">
          <q-item-section avatar><q-icon name="mdi-lifebuoy" /></q-item-section>
          <q-item-section>{{ t('nav.contact') }}</q-item-section>
        </q-item>
        <q-separator class="q-my-sm" />
        <q-item clickable :to="{ name: 'ustawienia' }">
          <q-item-section avatar><q-icon name="settings" /></q-item-section>
          <q-item-section>{{ t('nav.settings') }}</q-item-section>
        </q-item>
        <q-item v-if="session.isAuthenticated" clickable @click="logout">
          <q-item-section avatar><q-icon name="mdi-logout" /></q-item-section>
          <q-item-section>{{ t('nav.logout') }}</q-item-section>
        </q-item>
        <q-item v-else clickable :to="{ name: 'logowanie' }">
          <q-item-section avatar><q-icon name="mdi-login" /></q-item-section>
          <q-item-section>{{ t('nav.login') }}</q-item-section>
        </q-item>
      </q-list>
    </template>

    <template #bottom-nav>
      <q-tabs align="justify" dense no-caps>
        <q-route-tab :to="{ name: 'plan' }" icon="mdi-calendar-month" :label="t('nav.plan')" />
        <q-route-tab :to="{ name: 'modlitwy' }" icon="mdi-book-open-variant" :label="t('nav.prayers')" />
        <q-route-tab :to="{ name: 'spiewnik' }" icon="mdi-music-note" :label="t('nav.songbook')" />
        <q-route-tab :to="{ name: 'mapa' }" icon="mdi-map-outline" :label="t('nav.map')" />
      </q-tabs>
    </template>

    <UpdatePromptBar :visible="updateVisible" @update="refreshApp" @later="dismissUpdate" />
    <OfflineQueueBanner />
    <router-view />
  </AppShell>
</template>
