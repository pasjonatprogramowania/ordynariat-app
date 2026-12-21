<script setup lang="ts">
/**
 * Śpiewnik - lista pieśni wczytywana porcjami z serwera (infinite scroll).
 * Wyszukiwanie idzie do API (300 ms debounce); lista nie pobiera wszystkich pieśni.
 */
import { AnimatePresence, motion } from 'motion-v'
import { fadeSlideDownVariants, fadeSlideUpVariants } from '@ordynariat/ui/motion'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { describeChord } from '@ordynariat/ui'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import HighlightedText from '@ordynariat/ui/HighlightedText.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { rankSearchHits, type Song } from '@ordynariat/shared'
import { songSearchFields, useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useLazyRows } from '@/composables/useLazyRows'

const SEARCH_DEBOUNCE_MS = 300

const { t } = useI18n()
const library = useLibraryStore()
const pilgrimage = usePilgrimageStore()
const scroller = ref<{ reset: () => void } | null>(null)
/** Pełna treść wiersza pojawia się dopiero po wejściu w viewport (ADR-0103). */
const { isVisible, observe: observeRow } = useLazyRows()

/** Pieśni w kolejności trafności (tytuł przed treścią); bez frazy - kolejność z serwera. */
const rows = computed(() => rankSearchHits(library.songs.items, library.songs.itemsQuery, songSearchFields))

/** Pierwsze akordy pieśni w znormalizowanej notacji (`h` → `Bm`, `e` → `Em`). */
const firstChords = (song: Song): string =>
  [
    ...new Set(
      song.lines
        .map((line) => line.chords)
        .join(' ')
        .split(/\s+/)
        .filter(Boolean)
        .map((chord) => describeChord(chord)?.name)
        .filter((name): name is string => Boolean(name)),
    ),
  ]
    .slice(0, 4)
    .join(' ')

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
  await library.songs.setSort(value)
  scroller.value?.reset()
}

const categoryOptions = computed(() => [
  { label: t('common.all'), value: '' },
  ...library.songCategories.map((category) => ({ label: category, value: category })),
])

const onCategory = async (value: string): Promise<void> => {
  await library.songs.setCategory(value)
  scroller.value?.reset()
}

/** Pierwsza strona przy wejściu i przy zmianie pielgrzymki. */
const start = async (id?: string): Promise<void> => {
  const source = id ?? (pilgrimage.active?.id || pilgrimage.activeId || '')
  await Promise.all([library.songs.load(source, { reset: true }), library.loadSongCategories(source)])
  scroller.value?.reset()
}
watch(() => pilgrimage.active?.id || pilgrimage.activeId, start, { immediate: true })

const onLoad = async (_index: number, done?: (stop?: boolean) => void): Promise<void> => {
  const source = pilgrimage.active?.id || pilgrimage.activeId || ''
  await library.songs.load(source)
  done?.(!library.songs.hasMore)
}

const retry = (): void => {
  const source = pilgrimage.active?.id || pilgrimage.activeId || ''
  void library.songs.load(source)
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => library.songs.query,
  (value) => {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => {
      void (async () => {
        await library.songs.search(value)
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
      :model-value="library.songs.query"
      @update:model-value="(value) => (library.songs.query = value === null ? '' : String(value))"
      name="songbook-search"
      :label="t('songbook.search')"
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
          :model-value="library.songs.sort"
          name="songbook-sort"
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
          :model-value="library.songs.category"
          name="songbook-category"
          :options="categoryOptions"
          :label="t('common.category')"
          emit-value
          map-options
          outlined
          @update:model-value="onCategory"
        />
      </div>
    </div>

    <AnimatePresence>
      <motion.div
        v-if="library.songs.query.trim() && !library.songs.error"
        class="utd-search-status q-mb-sm"
        :variants="fadeSlideDownVariants"
        initial="hidden"
        animate="visible"
        exit="exit"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="songbook-search-status"
      >
        {{
          library.songs.loading
            ? t('common.searching')
            : t('common.found', { count: library.songs.items.length })
        }}
      </motion.div>
    </AnimatePresence>

    <q-banner v-if="library.songs.error" class="bg-warning text-white q-mb-md" role="alert">
      {{ t('common.error') }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="retry" />
      </template>
    </q-banner>

    <ListSkeleton v-if="library.songs.loading && !library.songs.items.length" :rows="5" />
    <motion.div
      v-else-if="!library.songs.loading && !library.songs.items.length && !library.songs.error"
      :variants="fadeSlideUpVariants"
      initial="hidden"
      animate="visible"
    >
      <EmptyState icon="mdi-music-off" :title="t('songbook.noResults')" />
    </motion.div>

    <q-infinite-scroll
      v-else-if="library.songs.items.length"
      ref="scroller"
      :disable="!library.songs.hasMore"
      @load="onLoad"
    >
      <q-list bordered separator role="none">
        <q-item
          v-for="row in rows"
          :key="row.item.id"
          :ref="(el) => observeRow(el, row.item.id)"
          class="utd-result"
          clickable
          :to="{ name: 'utwor', params: { slug: row.item.slug } }"
        >
          <q-item-section class="utd-result__main">
            <q-item-label><HighlightedText :segments="row.titleSegments" /></q-item-label>
            <q-item-label v-if="isVisible(row.item.id) && row.snippet" caption class="utd-result__secondary"
              ><HighlightedText :segments="row.snippet"
            /></q-item-label>
            <q-item-label
              v-else-if="!isVisible(row.item.id)"
              caption
              class="utd-result__secondary utd-result__placeholder"
              aria-hidden="true"
              data-testid="songbook-row-placeholder"
              >&nbsp;</q-item-label
            >
          </q-item-section>
          <q-item-section side class="utd-result__meta">
            <div v-if="isVisible(row.item.id)" class="row q-gutter-xs">
              <q-chip size="md" outline>{{ row.item.category }}</q-chip>
              <q-chip v-if="firstChords(row.item)" size="md" color="primary" text-color="white">{{
                firstChords(row.item)
              }}</q-chip>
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

/* Fragment wyniku: mniejszy niż tytuł i w kolorze tekstu drugorzędnego (issue #434). */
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
 * Na telefonie chipy schodzą pod tytuł i snippet: tekst dostaje pełną szerokość,
 * zamiast łamać się do dwóch kolumn obok kategorii i akordów.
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
