<script setup lang="ts">
/**
 * Śpiewnik - lista pieśni wczytywana porcjami z serwera (infinite scroll).
 * Wyszukiwanie idzie do API (300 ms debounce); lista nie pobiera wszystkich pieśni.
 */
import { onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { describeChord } from '@ordynariat/ui'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import type { Song } from '@ordynariat/shared'
import { useLibraryStore } from '@/stores/library'
import { usePilgrimageStore } from '@/stores/pilgrimage'

const SEARCH_DEBOUNCE_MS = 300

const { t } = useI18n()
const library = useLibraryStore()
const pilgrimage = usePilgrimageStore()
const scroller = ref<{ reset: () => void } | null>(null)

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

/** Pierwsza strona przy wejściu i przy zmianie pielgrzymki. */
const start = async (id?: string): Promise<void> => {
  if (!id) return
  await library.songs.load(id, { reset: true })
  scroller.value?.reset()
}
watch(() => pilgrimage.active?.id, start, { immediate: true })

const onLoad = async (_index: number, done?: (stop?: boolean) => void): Promise<void> => {
  const id = pilgrimage.active?.id
  if (id) await library.songs.load(id)
  done?.(!library.songs.hasMore)
}

const retry = (): void => {
  const id = pilgrimage.active?.id
  if (id) void library.songs.load(id)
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
  <q-page padding>
    <q-input
      v-model="library.songs.query"
      name="songbook-search"
      :label="t('songbook.search')"
      outlined
      clearable
      class="q-mb-md"
    >
      <template #prepend><q-icon name="mdi-magnify" /></template>
    </q-input>

    <q-banner v-if="library.songs.error" class="bg-warning text-white q-mb-md" role="alert">
      {{ t('common.error') }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="retry" />
      </template>
    </q-banner>

    <ListSkeleton v-if="library.songs.loading && !library.songs.items.length" :rows="5" />
    <EmptyState
      v-else-if="!library.songs.loading && !library.songs.items.length && !library.songs.error"
      icon="mdi-music-off"
      :title="t('songbook.noResults')"
    />

    <q-infinite-scroll
      v-else-if="library.songs.items.length"
      ref="scroller"
      :disable="!library.songs.hasMore"
      @load="onLoad"
    >
      <q-list bordered separator>
        <q-item
          v-for="song in library.songs.items"
          :key="song.id"
          clickable
          :to="{ name: 'utwor', params: { slug: song.slug } }"
        >
          <q-item-section>
            <q-item-label>{{ song.title }}</q-item-label>
            <q-item-label caption>{{ song.lines[0]?.text }}</q-item-label>
          </q-item-section>
          <q-item-section side>
            <div class="row q-gutter-xs">
              <q-chip size="sm" outline>{{ song.category }}</q-chip>
              <q-chip v-if="firstChords(song)" size="sm" color="primary" text-color="white">{{
                firstChords(song)
              }}</q-chip>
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
