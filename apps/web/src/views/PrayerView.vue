<script setup lang="ts">
/** Treść modlitwy - tekst bez renderowania HTML (zakaz v-html, AGENTS.md § 5). */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { useFavoritesStore } from '@/stores/favorites'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const route = useRoute()
const library = useLibraryStore()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const favorites = useFavoritesStore()

const prayer = computed(() => library.prayerBySlug(String(route.params.slug)))
const isFavorite = computed(() => (prayer.value ? favorites.isFavorite('prayer', prayer.value.id) : false))

const share = async (): Promise<void> => {
  if (!prayer.value) return
  const text = `${prayer.value.title}\n\n${prayer.value.body}`
  try {
    if (navigator.share) {
      await navigator.share({ title: prayer.value.title, text })
      return
    }
    await navigator.clipboard.writeText(text)
  } catch {
    /* użytkownik anulował albo brak schowka */
  }
}

const toggleFavorite = async (): Promise<void> => {
  const id = pilgrimage.active?.id
  if (!prayer.value || !id) return
  await favorites.toggle(id, 'prayer', prayer.value.id)
}
</script>

<template>
  <q-page padding>
    <template v-if="prayer">
      <q-btn
        flat
        color="primary"
        no-caps
        icon="mdi-arrow-left"
        :label="t('common.back')"
        :to="{ name: 'modlitwy' }"
        class="q-mb-sm"
      />
      <p class="text-body2 text-grey-7">{{ prayer.category }}</p>
      <h2 class="text-h5 q-mb-md">{{ prayer.title }}</h2>

      <q-card flat bordered class="q-pa-md">
        <p class="text-body2" style="white-space: pre-line">{{ prayer.body }}</p>
      </q-card>

      <div class="row q-gutter-sm q-mt-md">
        <q-btn
          outline
          color="primary"
          no-caps
          icon="mdi-share-variant"
          :label="t('prayer.share')"
          @click="share"
        />
        <q-btn
          v-if="session.isAuthenticated"
          outline
          color="primary"
          no-caps
          :icon="isFavorite ? 'mdi-heart' : 'mdi-heart-outline'"
          :label="isFavorite ? t('prayer.unfavorite') : t('prayer.favorite')"
          @click="toggleFavorite"
        />
      </div>
    </template>

    <EmptyState v-else icon="mdi-book-off-outline" :title="t('prayer.empty')" />
  </q-page>
</template>
