<script setup lang="ts">
/**
 * Widok utworu - tekst z akordami i diagramy chwytów (biblioteka svguitar).
 * Pieśń jest pobierana z serwera po `slug`; widok nie zależy od wcześniej
 * wczytanej listy śpiewnika.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useQuasar } from 'quasar'
import { useRoute } from 'vue-router'
import { describeChord, transposeChord } from '@ordynariat/ui'
import ChordDiagram from '@ordynariat/ui/ChordDiagram.vue'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import ShareSheet from '@/components/ShareSheet.vue'
import { useFavoritesStore } from '@/stores/favorites'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'
import { CHORD_DICTIONARY } from '@ordynariat/shared'
import type { Song, SongLine } from '@ordynariat/shared'
import type { Barre, Finger } from 'svguitar'

const { t } = useI18n()
const route = useRoute()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const favorites = useFavoritesStore()
const $q = useQuasar()

/** Słownik w formacie wejściowym `svguitar` - typy ze shared są readonly i szersze niż `Finger`/`Barre`. */
const dictionary: Record<string, { fingers: Finger[]; barres: Barre[] }> = {}
for (const [chord, shape] of Object.entries(CHORD_DICTIONARY)) {
  const entry = {
    fingers: shape.fingers.map(([string, fret]): Finger => [Number(string), fret]),
    barres: shape.barres.map((barre): Barre => ({ ...barre })),
  }
  dictionary[chord] = entry
  // Diagramy dostają transponowaną nazwę (`Em`), a słownik zna źródłowe `e`.
  const name = describeChord(chord)?.name
  if (name && name !== chord) dictionary[name] = entry
}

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

const isFavorite = computed(() => (song.value ? favorites.isFavorite('song', song.value.id) : false))

/** Wersy podzielone na zwrotki pustą linią - czytelne odstępy jak w śpiewniku. */
const stanzas = computed<SongLine[][]>(() => {
  const groups: SongLine[][] = []
  let current: SongLine[] = []
  for (const line of song.value?.lines ?? []) {
    if (!line.text.trim()) {
      if (current.length) {
        groups.push(current)
        current = []
      }
      continue
    }
    current.push(line)
  }
  if (current.length) groups.push(current)
  return groups
})

/** Tonacja: oryginał, +2 półtony, −2 półtony - cykl po kliknięciu akordu. */
const TRANSPOSE_STEPS = [0, 2, -2]
const transpose = ref(0)

const cycleChords = (): void => {
  const next = (TRANSPOSE_STEPS.indexOf(transpose.value) + 1) % TRANSPOSE_STEPS.length
  transpose.value = TRANSPOSE_STEPS[next] ?? 0
}

const transposeLabel = computed(() => {
  if (transpose.value === 0) return t('songbook.original')
  return transpose.value > 0 ? t('songbook.transposeUp') : t('songbook.transposeDown')
})

interface DisplayChord {
  raw: string
  name: string
}

/** Akordy wersu z nazwami po transpozycji; nieparsowalne zostają bez zmian. */
const chordsFor = (line: SongLine): DisplayChord[] =>
  line.chords
    .split(/\s+/)
    .filter(Boolean)
    .map((raw) => ({ raw, name: transposeChord(raw, transpose.value) ?? raw }))

const uniqueChords = computed(() => [
  ...new Set((song.value?.lines ?? []).flatMap((line) => chordsFor(line).map(({ name }) => name))),
])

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

/** W trybie ciemnym akcje muszą być jasne - akcent jest przygaszony. */
const actionColor = computed(() => ($q.dark.isActive ? 'white' : 'accent'))

const shareOpen = ref(false)
const shareUrl = ref('')

const openShare = (): void => {
  shareUrl.value = window.location.href
  shareOpen.value = true
}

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
      :color="actionColor"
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

      <p class="text-body2">
        {{ t('songbook.category') }}: <strong>{{ song.category }}</strong>
      </p>
      <div v-if="song.tags?.length" class="row q-gutter-xs q-mb-md">
        <q-chip v-for="tag in song.tags" :key="tag" size="sm" color="primary" text-color="white"
          >#{{ tag }}</q-chip
        >
      </div>

      <div class="q-mb-sm">
        <div class="text-caption text-grey-7">{{ t('songbook.transpose') }}: {{ transposeLabel }}</div>
        <div class="text-caption text-grey-7">{{ t('songbook.chordHint') }}</div>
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

      <q-card flat bordered class="q-pa-md q-mb-md utd-song-sheet">
        <template v-for="(stanza, stanzaIndex) in stanzas" :key="stanzaIndex">
          <q-separator v-if="stanzaIndex > 0" class="q-my-lg" />
          <section class="utd-stanza">
            <div v-for="(line, lineIndex) in stanza" :key="lineIndex" class="utd-line">
              <div class="utd-chords" :style="{ fontSize: `${Math.max(fontSize - 2, 12)}px` }">
                <template v-if="chordsFor(line).length">
                  <button
                    v-for="(chord, chordIndex) in chordsFor(line)"
                    :key="`${chord.raw}-${chordIndex}`"
                    type="button"
                    class="utd-chord text-accent"
                    :aria-label="`${chord.name} — ${t('songbook.chordHint')}`"
                    @click="cycleChords"
                  >
                    {{ chord.name }}
                  </button>
                </template>
                <span v-else />
              </div>
              <p class="utd-lyrics" :style="{ fontSize: `${fontSize}px` }">{{ line.text }}</p>
            </div>
          </section>
        </template>
      </q-card>

      <div class="row q-gutter-sm q-mt-md">
        <q-btn
          v-if="youtubeHref"
          outline
          :color="actionColor"
          no-caps
          icon="mdi-play-circle-outline"
          :href="youtubeHref"
          target="_blank"
          rel="noopener noreferrer"
          :label="youtubeLabel"
        />
        <q-btn
          outline
          :color="actionColor"
          no-caps
          icon="mdi-content-copy"
          :label="copied ? t('prayer.copied') : t('songbook.copy')"
          @click="copy"
        />
        <q-btn
          outline
          :color="actionColor"
          no-caps
          icon="mdi-share-variant"
          :label="t('prayer.share')"
          @click="openShare"
        />
        <q-btn
          v-if="session.isAuthenticated"
          outline
          :color="actionColor"
          no-caps
          :icon="isFavorite ? 'mdi-heart' : 'mdi-heart-outline'"
          :label="isFavorite ? t('prayer.unfavorite') : t('prayer.favorite')"
          @click="toggleFavorite"
        />
        <q-btn
          outline
          :color="actionColor"
          no-caps
          icon="mdi-format-size"
          :label="`${t('songbook.fontSize')} ${fontSize}`"
          @click="fontSize = fontSize >= 20 ? 14 : fontSize + 2"
        />
      </div>
    </template>

    <EmptyState v-else icon="mdi-music-off" :title="t('songbook.noResults')" />
    <ShareSheet v-model="shareOpen" :title="song?.title ?? ''" :url="shareUrl" />
  </q-page>
</template>

<style scoped>
.utd-song-sheet {
  line-height: 1.7;
}
.utd-line {
  display: grid;
  grid-template-columns: minmax(56px, 72px) 1fr;
  gap: 12px;
  align-items: baseline;
}
.utd-line + .utd-line {
  margin-top: 10px;
}
.utd-chords {
  margin-bottom: 2px;
  line-height: 1.2;
}
.utd-chord {
  appearance: none;
  background: none;
  border: 0;
  padding: 0;
  margin: 0 6px 0 0;
  font: inherit;
  font-weight: 700;
  letter-spacing: 0.04em;
  line-height: 1.2;
  cursor: pointer;
  min-height: 32px;
}
.utd-chord:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
.utd-lyrics {
  margin: 0;
  line-height: 1.7;
  white-space: pre-wrap;
}
</style>
