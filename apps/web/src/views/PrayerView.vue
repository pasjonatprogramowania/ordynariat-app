<script setup lang="ts">
/**
 * Treść modlitwy - tekst bez renderowania HTML (zakaz v-html, AGENTS.md § 5).
 * Modlitwa jest pobierana z serwera po `slug`; widok nie zależy od listy.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { getActivePinia } from 'pinia'
import { useQuasar } from 'quasar'
import { useRoute } from 'vue-router'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import ShareSheet from '@/components/ShareSheet.vue'
import { notifyLater } from '@/app/notifyLater'
import { buildPublicAppUrl } from '@/utils/publicLinks'
import { useFavoritesStore } from '@/stores/favorites'
import { useLibraryStore } from '@/stores/library'
import { useOfflineStore } from '@/stores/offline'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import { splitPrayerSections } from '@/utils/prayerSections'
import type { Prayer } from '@ordynariat/shared'

const { t } = useI18n()
const route = useRoute()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const favorites = useFavoritesStore()
const $q = useQuasar()

/** Przypinanie offline nie wymaga konta; bez Pinii (testy widoku) przycisk jest ukryty. */
const offline = getActivePinia() ? useOfflineStore() : null
const library = getActivePinia() ? useLibraryStore() : null

const prayer = ref<Prayer | null>(null)
const loading = ref(false)
let requestId = 0

const slug = computed(() => String(route.params.slug ?? ''))

const loadPrayer = async (): Promise<void> => {
  if (!slug.value) {
    prayer.value = null
    loading.value = false
    return
  }
  const pilgrimageId = pilgrimage.active?.id || pilgrimage.activeId
  const current = ++requestId
  loading.value = true
  const repos = await session.loadRepos()
  const result = pilgrimageId
    ? await repos.prayers.bySlug(pilgrimageId, slug.value)
    : await repos.prayers.bySlugPublic(slug.value)
  if (current !== requestId) return
  if (result.ok) {
    prayer.value = result.data
  } else {
    // Offline: pokaż migawkę przypiętą przez użytkownika albo pozycję wczytaną na liście modlitw.
    const saved = offline?.savedPrayers.find((entry) => entry.prayer.slug === slug.value)?.prayer
    const fromLibrary = library?.prayers.items.find((entry) => entry.slug === slug.value)
    prayer.value = saved ?? fromLibrary ?? null
  }
  loading.value = false
}

watch([slug, () => pilgrimage.active?.id || pilgrimage.activeId], loadPrayer, { immediate: true })

const isFavorite = computed(() => (prayer.value ? favorites.isFavorite('prayer', prayer.value.id) : false))

const offlinePinned = computed(() =>
  prayer.value && offline ? offline.isPrayerPinned(prayer.value.slug) : false,
)

const toggleOffline = (): void => {
  if (!prayer.value || !offline) return
  if (offline.isPrayerPinned(prayer.value.slug)) {
    offline.unpinPrayer(prayer.value.slug)
    notifyLater({ type: 'positive', message: t('offline.removed') })
  } else {
    offline.pinPrayer(prayer.value)
    notifyLater({ type: 'positive', message: t('offline.saved') })
  }
}

/** Czytelne sekcje po kilka zdań zamiast jednego bloku tekstu. */
const sections = computed(() => splitPrayerSections(prayer.value?.body ?? ''))

/** W trybie ciemnym akcje muszą być jasne. */
const actionColor = computed(() => ($q.dark.isActive ? 'white' : 'accent'))

const shareOpen = ref(false)
const shareUrl = ref('')

const openShare = (): void => {
  shareUrl.value = buildPublicAppUrl(route.fullPath)
  shareOpen.value = true
}

const toggleFavorite = async (): Promise<void> => {
  const id = pilgrimage.active?.id
  if (!prayer.value || !id) return
  await favorites.toggle(id, 'prayer', prayer.value.id)
}
</script>

<template>
  <div class="q-layout-padding">
    <q-btn
      flat
      :color="actionColor"
      no-caps
      icon="mdi-arrow-left"
      :label="t('common.back')"
      :to="{ name: 'modlitwy' }"
      class="q-mb-sm utd-back-flush"
    />

    <ListSkeleton v-if="loading" :rows="4" />

    <template v-else-if="prayer">
      <p class="text-body2 text-grey-7">{{ prayer.category }}</p>
      <h2 class="text-h5 q-mb-md">{{ prayer.title }}</h2>

      <q-card flat bordered class="q-pa-md">
        <div class="text-body1">
          <p v-for="(section, index) in sections" :key="`${index}-${section}`" class="q-mb-lg prayer-section">
            {{ section }}
          </p>
        </div>
      </q-card>

      <div class="row q-gutter-sm q-mt-md">
        <q-btn
          v-if="offline"
          outline
          :color="actionColor"
          no-caps
          :icon="offlinePinned ? 'mdi-cloud-check-outline' : 'mdi-download'"
          :aria-label="offlinePinned ? t('offline.saved') : t('offline.save')"
          class="utd-offline-btn"
          data-testid="prayer-offline-toggle"
          @click="toggleOffline"
        />
        <q-btn
          outline
          :color="actionColor"
          no-caps
          icon="mdi-share-variant"
          :aria-label="t('prayer.share')"
          @click="openShare"
        />
        <q-btn
          v-if="session.isAuthenticated"
          outline
          :color="actionColor"
          no-caps
          :icon="isFavorite ? 'mdi-heart' : 'mdi-heart-outline'"
          :aria-label="isFavorite ? t('prayer.unfavorite') : t('prayer.favorite')"
          @click="toggleFavorite"
        />
      </div>
    </template>

    <EmptyState v-else icon="mdi-book-off-outline" :title="t('prayer.empty')" />
    <ShareSheet v-model="shareOpen" :title="prayer?.title ?? ''" :url="shareUrl" />
  </div>
</template>

<style scoped>
.prayer-section {
  line-height: 1.9;
}
.utd-offline-btn {
  min-height: 44px;
}
</style>
