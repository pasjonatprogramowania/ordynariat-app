<script setup lang="ts">
/** Śpiewnik - lista pieśni z API z wyszukiwaniem. */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { useLibraryStore } from '@/stores/library'

const { t } = useI18n()
const library = useLibraryStore()
const query = ref('')

const songs = computed(() => {
  const needle = query.value.trim().toLowerCase()
  const all = [...library.songs].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
  if (!needle) return all
  return all.filter((song) =>
    [song.title, song.category ?? '', song.lines[0]?.text ?? ''].join(' ').toLowerCase().includes(needle),
  )
})

const firstChords = (song: { lines: { chords: string }[] }): string =>
  [
    ...new Set(
      song.lines
        .map((line) => line.chords)
        .join(' ')
        .split(/\s+/)
        .filter(Boolean),
    ),
  ]
    .slice(0, 4)
    .join(' ')
</script>

<template>
  <q-page padding>
    <q-input
      v-model="query"
      name="songbook-search"
      :label="t('songbook.search')"
      outlined
      clearable
      class="q-mb-md"
    >
      <template #prepend><q-icon name="mdi-magnify" /></template>
    </q-input>

    <ListSkeleton v-if="library.loading && !songs.length" :rows="5" />
    <EmptyState v-else-if="!songs.length" icon="mdi-music-off" :title="t('songbook.noResults')" />

    <q-list v-else bordered separator>
      <q-item
        v-for="song in songs"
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
  </q-page>
</template>
