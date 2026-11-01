<script setup lang="ts">
/**
 * Strefa Ducha - lista modlitw wczytywana porcjami z serwera (infinite scroll).
 * Wyszukiwanie idzie do API (300 ms debounce); lista nie pobiera wszystkich modlitw.
 */
import { onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'

const SEARCH_DEBOUNCE_MS = 300

const { t } = useI18n()
const library = useLibraryStore()
const pilgrimage = usePilgrimageStore()
const scroller = ref<{ reset: () => void } | null>(null)

/** Pierwsza strona przy wejściu i przy zmianie pielgrzymki. */
const start = async (id?: string): Promise<void> => {
  if (!id) return
  await library.prayers.load(id, { reset: true })
  scroller.value?.reset()
}
watch(() => pilgrimage.active?.id, start, { immediate: true })

const onLoad = async (_index: number, done?: (stop?: boolean) => void): Promise<void> => {
  const id = pilgrimage.active?.id
  if (id) await library.prayers.load(id)
  done?.(!library.prayers.hasMore)
}

const retry = (): void => {
  const id = pilgrimage.active?.id
  if (id) void library.prayers.load(id)
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => library.prayers.query,
  (value) => {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => {
      void (async () => {
        await library.prayers.search(value)
        scroller.value?.reset()
      })()
    }, SEARCH_DEBOUNCE_MS)
  },
)

onBeforeUnmount(() => clearTimeout(searchTimer))
</script>

<template>
  <q-page padding>
    <q-input
      v-model="library.prayers.query"
      name="prayers-search"
      :label="t('prayer.search')"
      outlined
      clearable
      class="q-mb-md"
    >
      <template #prepend><q-icon name="mdi-magnify" /></template>
    </q-input>

    <q-card flat bordered class="q-pa-md q-mb-md">
      <h2 class="text-subtitle1">{{ t('prayer.inspiration') }}</h2>
      <p class="text-body2 text-grey-7 q-mt-xs">{{ t('prayer.inspirationText') }}</p>
    </q-card>

    <q-banner v-if="library.prayers.error" class="bg-warning text-white q-mb-md" role="alert">
      {{ t('common.error') }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="retry" />
      </template>
    </q-banner>

    <ListSkeleton v-if="library.prayers.loading && !library.prayers.items.length" :rows="4" />
    <EmptyState
      v-else-if="!library.prayers.loading && !library.prayers.items.length && !library.prayers.error"
      :title="t('common.empty')"
    />

    <q-infinite-scroll
      v-else-if="library.prayers.items.length"
      ref="scroller"
      :disable="!library.prayers.hasMore"
      @load="onLoad"
    >
      <q-list bordered separator>
        <q-item
          v-for="prayer in library.prayers.items"
          :key="prayer.id"
          clickable
          :to="{ name: 'modlitwa', params: { slug: prayer.slug } }"
        >
          <q-item-section>
            <q-item-label>{{ prayer.title }}</q-item-label>
            <q-item-label caption>{{ prayer.subtitle }}</q-item-label>
          </q-item-section>
          <q-item-section side>
            <div class="row items-center q-gutter-xs">
              <q-chip v-if="prayer.category" size="sm" outline>{{ prayer.category }}</q-chip>
              <q-icon name="mdi-chevron-right" />
            </div>
          </q-item-section>
        </q-item>
      </q-list>

      <template #loading>
        <div class="row justify-center q-my-md" aria-hidden="true">
          <q-spinner-dots color="primary" size="40px" />
        </div>
      </template>
    </q-infinite-scroll>
  </q-page>
</template>
