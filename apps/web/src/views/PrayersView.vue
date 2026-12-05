<script setup lang="ts">
/**
 * Strefa Ducha - lista modlitw wczytywana porcjami z serwera (infinite scroll).
 * Wyszukiwanie idzie do API (300 ms debounce); lista nie pobiera wszystkich modlitw.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { rankSearchHits } from '@ordynariat/shared'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import HighlightedText from '@ordynariat/ui/HighlightedText.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { prayerSearchFields, useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'

const SEARCH_DEBOUNCE_MS = 300

const { t } = useI18n()
const library = useLibraryStore()
const pilgrimage = usePilgrimageStore()
const scroller = ref<{ reset: () => void } | null>(null)

/** Modlitwy w kolejności trafności (tytuł przed treścią); bez frazy - kolejność z serwera. */
const rows = computed(() =>
  rankSearchHits(library.prayers.items, library.prayers.appliedQuery, prayerSearchFields),
)

const sortOptions = computed(() => [
  { label: t('common.sortDefault'), value: '' },
  { label: 'A–Z', value: 'title' },
  { label: 'Z–A', value: '-title' },
  { label: t('common.sortLongest'), value: '-content_length' },
  { label: t('common.sortShortest'), value: 'content_length' },
  { label: t('common.sortNewest'), value: '-created' },
])

/** Zmiana porządku: serwer dostaje nowy `sort`, lista rusza od pierwszej strony. */
const onSort = async (value: string): Promise<void> => {
  await library.prayers.setSort(value)
  scroller.value?.reset()
}

const categoryOptions = computed(() => [
  { label: t('common.allCategories'), value: '' },
  ...library.prayerCategories.map((category) => ({ label: category, value: category })),
])

const onCategory = async (value: string): Promise<void> => {
  await library.prayers.setCategory(value)
  scroller.value?.reset()
}

/** Pierwsza strona przy wejściu i przy zmianie pielgrzymki. */
const start = async (id?: string): Promise<void> => {
  const source = id ?? (pilgrimage.active?.id || pilgrimage.activeId || '')
  await Promise.all([library.prayers.load(source, { reset: true }), library.loadPrayerCategories(source)])
  scroller.value?.reset()
}
watch(() => pilgrimage.active?.id || pilgrimage.activeId, start, { immediate: true })

const onLoad = async (_index: number, done?: (stop?: boolean) => void): Promise<void> => {
  const source = pilgrimage.active?.id || pilgrimage.activeId || ''
  await library.prayers.load(source)
  done?.(!library.prayers.hasMore)
}

const retry = (): void => {
  const source = pilgrimage.active?.id || pilgrimage.activeId || ''
  void library.prayers.load(source)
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
  <div class="q-layout-padding">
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

    <div class="row q-col-gutter-sm q-mb-md">
      <div class="col-12 col-sm-6">
        <q-select
          :model-value="library.prayers.sort"
          name="prayers-sort"
          :options="sortOptions"
          :label="t('common.sort')"
          emit-value
          map-options
          outlined
          @update:model-value="onSort"
        />
      </div>
      <div class="col-12 col-sm-6">
        <q-select
          :model-value="library.prayers.category"
          name="prayers-category"
          :options="categoryOptions"
          :label="t('common.category')"
          emit-value
          map-options
          outlined
          @update:model-value="onCategory"
        />
      </div>
    </div>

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
      <q-list bordered separator role="none">
        <q-item
          v-for="row in rows"
          :key="row.item.id"
          clickable
          :to="{ name: 'modlitwa', params: { slug: row.item.slug } }"
        >
          <q-item-section>
            <q-item-label><HighlightedText :segments="row.titleSegments" /></q-item-label>
            <q-item-label v-if="row.snippet" caption
              ><HighlightedText :segments="row.snippet"
            /></q-item-label>
            <q-item-label v-else caption>{{ row.item.subtitle }}</q-item-label>
          </q-item-section>
          <q-item-section side>
            <div class="row items-center q-gutter-xs">
              <q-chip v-if="row.item.category" size="md" outline>{{ row.item.category }}</q-chip>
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
  </div>
</template>
