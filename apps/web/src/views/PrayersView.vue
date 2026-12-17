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
import { useLazyRows } from '@/composables/useLazyRows'

const SEARCH_DEBOUNCE_MS = 300

const { t } = useI18n()
const library = useLibraryStore()
const pilgrimage = usePilgrimageStore()
const scroller = ref<{ reset: () => void } | null>(null)
/** Pełna treść wiersza pojawia się dopiero po wejściu w viewport (ADR-0103). */
const { isVisible, observe: observeRow } = useLazyRows()

/** Modlitwy w kolejności trafności (tytuł przed treścią); bez frazy - kolejność z serwera. */
const rows = computed(() =>
  rankSearchHits(library.prayers.items, library.prayers.itemsQuery, prayerSearchFields),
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
  { label: t('common.all'), value: '' },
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
      :model-value="library.prayers.query"
      @update:model-value="(value) => (library.prayers.query = value === null ? '' : String(value))"
      name="prayers-search"
      :label="t('prayer.search')"
      outlined
      clearable
      clear-icon="mdi-close"
      class="utd-search-field q-mb-md"
    >
      <template #prepend><q-icon name="mdi-magnify" /></template>
    </q-input>

    <div class="row q-col-gutter-sm q-mb-md">
      <div class="col-6">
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
      <div class="col-6">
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

    <div
      v-if="library.prayers.query.trim() && !library.prayers.error"
      class="utd-search-status q-mb-sm"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-testid="prayers-search-status"
    >
      {{
        library.prayers.loading
          ? t('common.searching')
          : t('common.found', { count: library.prayers.items.length })
      }}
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
      :title="library.prayers.query.trim() ? t('prayer.empty') : t('common.empty')"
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
          :ref="(el) => observeRow(el, row.item.id)"
          class="utd-result"
          clickable
          :to="{ name: 'modlitwa', params: { slug: row.item.slug } }"
        >
          <q-item-section class="utd-result__main">
            <q-item-label><HighlightedText :segments="row.titleSegments" /></q-item-label>
            <template v-if="isVisible(row.item.id)">
              <q-item-label v-if="row.snippet" caption class="utd-result__secondary"
                ><HighlightedText :segments="row.snippet"
              /></q-item-label>
              <q-item-label v-else caption class="utd-result__secondary">{{
                row.item.subtitle
              }}</q-item-label>
            </template>
            <q-item-label
              v-else
              caption
              class="utd-result__secondary utd-result__placeholder"
              aria-hidden="true"
              data-testid="prayers-row-placeholder"
              >&nbsp;</q-item-label
            >
          </q-item-section>
          <q-item-section side class="utd-result__meta">
            <div v-if="isVisible(row.item.id)" class="row items-center q-gutter-xs">
              <q-chip v-if="row.item.category" size="md" outline>{{ row.item.category }}</q-chip>
              <q-icon class="gt-xs" name="mdi-chevron-right" />
            </div>
            <div v-else class="utd-result__placeholder" aria-hidden="true" />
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

<style scoped>
.utd-search-status {
  font-size: var(--fs-md);
  line-height: 1.45;
}

/* Fragment wyniku (lub podtytuł): mniejszy niż tytuł i w kolorze tekstu drugorzędnego (issue #434). */
.utd-result__secondary {
  font-size: var(--fs-sm);
  line-height: 1.45;
  color: var(--q-text-secondary);
}

/* Zarezerwowana wysokość placeholdera: ujawnienie wiersza nie skacze w layoutcie (ADR-0103). */
.utd-result__placeholder {
  min-height: 1.45em;
}

/*
 * Na telefonie chip kategorii schodzi pod tytuł i snippet: tekst dostaje pełną
 * szerokość, a chevron znika, bo cały wiersz jest linkiem.
 */
@media (max-width: 599.98px) {
  .utd-result {
    flex-wrap: wrap;
  }

  .utd-result__main {
    flex: 1 1 100%;
  }

  .utd-result__meta {
    flex: 0 0 100%;
    align-items: flex-start;
    justify-content: flex-start;
    padding: 8px 0 0;
  }
}
</style>
