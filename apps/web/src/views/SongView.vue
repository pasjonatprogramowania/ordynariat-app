<script setup lang="ts">
/**
 * Widok utworu - tekst z akordami i diagramy chwytów (biblioteka svguitar).
 * Pieśń jest pobierana z serwera po `slug`; widok nie zależy od wcześniej
 * wczytanej listy śpiewnika.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import ChordDiagram from '@ordynariat/ui/ChordDiagram.vue'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { useFavoritesStore } from '@/stores/favorites'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import { CHORD_DICTIONARY } from '@ordynariat/shared'
import type { Song } from '@ordynariat/shared'
import type { Barre, Finger } from 'svguitar'

const { t } = useI18n()
const route = useRoute()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const favorites = useFavoritesStore()

/** Słownik w formacie wejściowym `svguitar` - typy ze shared są readonly i szersze niż `Finger`/`Barre`. */
const dictionary: Record<string, { fingers: Finger[]; barres: Barre[] }> = Object.fromEntries(
  Object.entries(CHORD_DICTIONARY).map(([chord, shape]) => [
    chord,
    {
      fingers: shape.fingers.map(([string, fret]): Finger => [Number(string), fret]),
      barres: shape.barres.map((barre): Barre => ({ ...barre })),
    },
  ]),
)

const song = ref<Song | null>(null)
const loading = ref(false)
let requestId = 0

const slug = computed(() => String(route.params.slug ?? ''))

const loadSong = async (): Promise<void> => {
  const pilgrimageId = pilgrimage.active?.id
  if (!pilgrimageId || !slug.value) {
    song.value = null
    loading.value = false
    return
  }
  const current = ++requestId
  loading.value = true
  const repos = await session.loadRepos()
  const result = await repos.songs.bySlug(pilgrimageId, slug.value)
  if (current !== requestId) return
  song.value = result.ok ? result.data : null
  loading.value = false
}

watch([slug, () => pilgrimage.active?.id], loadSong, { immediate: true })

const uniqueChords = computed(() => [
  ...new Set((song.value?.lines ?? []).flatMap((line) => line.chords.split(/\s+/)).filter(Boolean)),
])
const isFavorite = computed(() => (song.value ? favorites.isFavorite('song', song.value.id) : false))

/** Zapisany link do wykonania albo wyszukiwanie w YouTube - nigdy nie wymyślamy nagrania. */
const youtubeHref = computed(() => {
  if (!song.value) return null
  return (
    song.value.youtubeUrl ??
    `https://www.youtube.com/results?search_query=${encodeURIComponent(`${song.value.title} pieśń`)}`
  )
})
const youtubeLabel = computed(() =>
  song.value?.youtubeUrl ? t('songbook.watch') : t('songbook.searchYoutube'),
)

const fontSize = ref(14)
const copied = ref(false)

const copy = async (): Promise<void> => {
  if (!song.value) return
  try {
    await navigator.clipboard.writeText(
      song.value.lines.map((line) => `${line.text} [${line.chords}]`).join('\n'),
    )
    copied.value = true
    window.setTimeout(() => (copied.value = false), 2000)
  } catch {
    /* brak schowka */
  }
}

const toggleFavorite = async (): Promise<void> => {
  const id = pilgrimage.active?.id
  if (!song.value || !id) return
  await favorites.toggle(id, 'song', song.value.id)
}
</script>

<template>
  <q-page padding>
    <q-btn
      flat
      color="accent"
      no-caps
      icon="mdi-arrow-left"
      :label="t('common.back')"
      :to="{ name: 'spiewnik' }"
      class="q-mb-sm"
    />

    <ListSkeleton v-if="loading" :rows="5" />

    <template v-else-if="song">
      <p class="text-body2 text-grey-7">{{ t('songbook.instrument') }}</p>
      <h2 class="text-h5">{{ song.title }}</h2>

      <p class="text-body2 q-mt-sm">
        {{ t('songbook.author') }}: <strong>{{ song.author ?? '-' }}</strong>
      </p>
      <p class="text-body2">
        {{ t('songbook.category') }}: <strong>{{ song.category }}</strong>
      </p>
      <div v-if="song.tags?.length" class="row q-gutter-xs q-mb-md">
        <q-chip v-for="tag in song.tags" :key="tag" size="sm" color="primary" text-color="white"
          >#{{ tag }}</q-chip
        >
      </div>

      <q-card flat bordered class="q-pa-md q-mb-md">
        <div class="row q-gutter-md justify-center">
          <ChordDiagram
            v-for="chord in uniqueChords"
            :key="chord"
            :chord="chord"
            :fingers="dictionary[chord]?.fingers"
            :barres="dictionary[chord]?.barres"
          />
        </div>
      </q-card>

      <q-list bordered>
        <q-item v-for="(line, index) in song.lines" :key="index">
          <q-item-section>
            <q-item-label :style="{ fontSize: `${fontSize}px`, whiteSpace: 'pre-line' }">{{
              line.text
            }}</q-item-label>
          </q-item-section>
          <q-item-section side>
            <q-item-label class="text-accent" :style="{ fontSize: `${fontSize}px` }">
              <strong>{{ line.chords }}</strong>
            </q-item-label>
          </q-item-section>
        </q-item>
      </q-list>

      <div class="row q-gutter-sm q-mt-md">
        <q-btn
          v-if="youtubeHref"
          outline
          color="accent"
          no-caps
          icon="mdi-play-circle-outline"
          :href="youtubeHref"
          target="_blank"
          rel="noopener noreferrer"
          :label="youtubeLabel"
        />
        <q-btn
          outline
          color="accent"
          no-caps
          icon="mdi-content-copy"
          :label="copied ? t('prayer.copied') : t('songbook.copy')"
          @click="copy"
        />
        <q-btn
          v-if="session.isAuthenticated"
          outline
          color="accent"
          no-caps
          :icon="isFavorite ? 'mdi-heart' : 'mdi-heart-outline'"
          :label="isFavorite ? t('prayer.unfavorite') : t('prayer.favorite')"
          @click="toggleFavorite"
        />
        <q-btn
          outline
          color="accent"
          no-caps
          icon="mdi-format-size"
          :label="`${t('songbook.fontSize')} ${fontSize}`"
          @click="fontSize = fontSize >= 20 ? 14 : fontSize + 2"
        />
      </div>
    </template>

    <EmptyState v-else icon="mdi-music-off" :title="t('songbook.noResults')" />
  </q-page>
</template>
