<script setup lang="ts">
/**
 * Zapisane offline - przypięte pieśni i modlitwy oraz grupowy zapis danych pielgrzymki.
 * Widok nie wykonuje żadnych żądań sieci przy montowaniu; listy czyta wprost
 * z migawek w localStorage, więc działają bez połączenia.
 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { useNetworkStatus } from '@/app/composables/useNetworkStatus'
import { notifyLater } from '@/app/notifyLater'
import { useOfflineStore } from '@/stores/offline'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const offline = useOfflineStore()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const { isOnline } = useNetworkStatus()

const syncing = ref(false)

const formatDateTime = (iso: string): string => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short' })
}

const removeSong = (slug: string): void => {
  offline.unpinSong(slug)
  notifyLater({ type: 'positive', message: t('offline.removed') })
}

const removePrayer = (slug: string): void => {
  offline.unpinPrayer(slug)
  notifyLater({ type: 'positive', message: t('offline.removed') })
}

/**
 * Ogrzewa cache treści pielgrzymki: plan, wydarzenia, punkty mapy, aktualności
 * i dokumenty przechodzą przez `cachedResult` i zostają w localStorage.
 * Kontakty są danymi osobowymi (NetworkOnly) - zapisujemy je wyłącznie jako
 * jawną migawkę w `offline.savePilgrimageData`, razem z dokumentami, żeby
 * widoki kontaktu i dokumentów działały offline po zapisie.
 */
const syncAll = async (): Promise<void> => {
  const id = pilgrimage.active?.id
  if (!id) {
    notifyLater({ type: 'negative', message: t('offline.syncFailed') })
    return
  }
  syncing.value = true
  try {
    const repos = await session.loadRepos()
    const results = await Promise.allSettled([
      repos.planDays.list(id),
      repos.events.list(id),
      repos.mapPoints.list(id),
      repos.news.list(id),
      repos.people.list(id),
      repos.documents.list(id),
    ])
    const succeeded = results.filter((result) => result.status === 'fulfilled' && result.value.ok).length
    const peopleResult = results[4]
    const documentsResult = results[5]
    if (
      peopleResult?.status === 'fulfilled' &&
      peopleResult.value.ok &&
      documentsResult?.status === 'fulfilled' &&
      documentsResult.value.ok
    ) {
      offline.savePilgrimageData({
        contacts: peopleResult.value.data,
        documents: documentsResult.value.data.filter((doc) => doc.isPublished),
      })
    }
    if (succeeded > 0) {
      offline.setLastSyncAt(new Date().toISOString())
      notifyLater({ type: 'positive', message: t('offline.syncDone') })
    } else {
      notifyLater({ type: 'negative', message: t('offline.syncFailed') })
    }
  } catch {
    notifyLater({ type: 'negative', message: t('offline.syncFailed') })
  } finally {
    syncing.value = false
  }
}
</script>

<template>
  <div class="q-layout-padding">
    <h1 class="text-h5 q-mt-none">{{ t('offline.title') }}</h1>

    <q-banner
      v-if="!isOnline"
      data-testid="offline-saved-hint"
      role="status"
      class="bg-warning text-black q-mb-md"
    >
      <q-icon name="mdi-cloud-off-outline" class="q-mr-sm" />{{ t('offline.banner') }}
    </q-banner>

    <h2 class="text-h6">{{ t('offline.songs') }} ({{ offline.songCount }})</h2>
    <EmptyState v-if="!offline.savedSongs.length" icon="mdi-download" :title="t('offline.empty')" />
    <q-list v-else bordered separator class="q-mb-lg">
      <q-item v-for="entry in offline.savedSongs" :key="entry.song.slug">
        <q-item-section>
          <q-item-label>
            <router-link :to="{ name: 'utwor', params: { slug: entry.song.slug } }">
              {{ entry.song.title }}
            </router-link>
          </q-item-label>
          <q-item-label v-if="entry.song.category" caption>{{ entry.song.category }}</q-item-label>
          <q-item-label caption>{{
            t('offline.savedAt', { time: formatDateTime(entry.savedAt) })
          }}</q-item-label>
        </q-item-section>
        <q-item-section side>
          <q-btn
            flat
            no-caps
            icon="mdi-delete-outline"
            :label="t('offline.remove')"
            :aria-label="`${t('offline.remove')}: ${entry.song.title}`"
            class="utd-offline-btn"
            data-testid="offline-remove-song"
            @click="removeSong(entry.song.slug)"
          />
        </q-item-section>
      </q-item>
    </q-list>

    <h2 class="text-h6">{{ t('offline.prayers') }} ({{ offline.prayerCount }})</h2>
    <EmptyState v-if="!offline.savedPrayers.length" icon="mdi-download" :title="t('offline.empty')" />
    <q-list v-else bordered separator class="q-mb-lg">
      <q-item v-for="entry in offline.savedPrayers" :key="entry.prayer.slug">
        <q-item-section>
          <q-item-label>
            <router-link :to="{ name: 'modlitwa', params: { slug: entry.prayer.slug } }">
              {{ entry.prayer.title }}
            </router-link>
          </q-item-label>
          <q-item-label v-if="entry.prayer.category" caption>{{ entry.prayer.category }}</q-item-label>
          <q-item-label caption>{{
            t('offline.savedAt', { time: formatDateTime(entry.savedAt) })
          }}</q-item-label>
        </q-item-section>
        <q-item-section side>
          <q-btn
            flat
            no-caps
            icon="mdi-delete-outline"
            :label="t('offline.remove')"
            :aria-label="`${t('offline.remove')}: ${entry.prayer.title}`"
            class="utd-offline-btn"
            data-testid="offline-remove-prayer"
            @click="removePrayer(entry.prayer.slug)"
          />
        </q-item-section>
      </q-item>
    </q-list>

    <h2 class="text-h6">{{ t('offline.data') }}</h2>
    <p v-if="offline.lastSyncAt" class="text-body2" data-testid="offline-sync-status">
      {{ t('offline.syncDone') }} {{ formatDateTime(offline.lastSyncAt) }}
    </p>
    <q-btn
      color="primary"
      no-caps
      icon="mdi-update"
      :label="t('offline.syncAll')"
      :loading="syncing"
      class="utd-offline-btn"
      data-testid="offline-sync-all"
      @click="syncAll"
    />
  </div>
</template>

<style scoped>
.utd-offline-btn {
  min-height: 44px;
}
</style>
