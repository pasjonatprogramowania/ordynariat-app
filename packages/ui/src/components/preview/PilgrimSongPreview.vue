<script setup lang="ts">
/**
 * Podgląd pieśni dla panelu organizatora - lista, a po wybraniu tekst z akordami.
 * Ten sam układ co w aplikacji pielgrzyma, bez akcji zapisu: tylko czytanie.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { QBtn, QCard, QChip, QItem, QItemLabel, QItemSection, QList, QSeparator, useQuasar } from 'quasar'
import { CHORD_DICTIONARY } from '@ordynariat/shared'
import type { Song, SongLine } from '@ordynariat/shared'
import type { Barre, Finger } from 'svguitar'
import { describeChord, transposeChord } from '../../chords.js'
import ChordDiagram from '../ChordDiagram.vue'
import EmptyState from '../EmptyState.vue'
import ListSkeleton from '../ListSkeleton.vue'

const props = withDefaults(
  defineProps<{
    /** Pieśni do pokazania. */
    songs: Song[]
    /** Trwa ładowanie - pokaż szkielet zamiast pustego stanu. */
    loading?: boolean
    /** Nagłówek pustego stanu. */
    emptyTitle: string
  }>(),
  { loading: false },
)

const { t } = useI18n()
const $q = useQuasar()

const selectedSong = ref<Song | null>(null)
const transpose = ref(0)
const fontSize = ref(14)
const instrument = ref<'guitar' | 'ukulele'>('guitar')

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

const openSong = (song: Song): void => {
  selectedSong.value = song
  transpose.value = 0
}

/** Pierwsze akordy pieśni - skrót na liście, maksymalnie cztery unikalne nazwy. */
const firstChords = (song: Song): string[] => {
  const names: string[] = []
  for (const line of song.lines) {
    for (const raw of line.chords.split(/\s+/)) {
      if (!raw) continue
      const name = describeChord(raw)?.name ?? raw
      if (!names.includes(name)) names.push(name)
      if (names.length === 4) return names
    }
  }
  return names
}

/** Wersy podzielone na zwrotki pustą linią - czytelne odstępy jak w śpiewniku. */
const stanzas = computed<SongLine[][]>(() => {
  const groups: SongLine[][] = []
  let current: SongLine[] = []
  for (const line of selectedSong.value?.lines ?? []) {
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

const cycleChords = (): void => {
  const next = (TRANSPOSE_STEPS.indexOf(transpose.value) + 1) % TRANSPOSE_STEPS.length
  transpose.value = TRANSPOSE_STEPS[next] ?? 0
}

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
  ...new Set((selectedSong.value?.lines ?? []).flatMap((line) => chordsFor(line).map(({ name }) => name))),
])

const toggleInstrument = (): void => {
  instrument.value = instrument.value === 'guitar' ? 'ukulele' : 'guitar'
}

watch(
  () => props.songs,
  (songs) => {
    if (selectedSong.value && !songs.some((song) => song.id === selectedSong.value?.id)) {
      selectedSong.value = null
    }
  },
)
</script>

<template>
  <template v-if="!selectedSong">
    <ListSkeleton v-if="loading && !songs.length" :rows="5" />
    <EmptyState v-else-if="!songs.length" icon="mdi-music-off" :title="emptyTitle" />
    <QList v-else bordered separator role="none">
      <QItem v-for="song in songs" :key="song.id" clickable @click="openSong(song)">
        <QItemSection>
          <QItemLabel>{{ song.title }}</QItemLabel>
          <div class="row items-center q-gutter-xs q-mt-xs">
            <QChip v-if="song.category" outline size="sm" :label="song.category" />
            <QChip
              v-for="chord in firstChords(song)"
              :key="`${song.id}-${chord}`"
              color="primary"
              text-color="white"
              size="sm"
              :label="chord"
            />
          </div>
        </QItemSection>
      </QItem>
    </QList>
  </template>

  <div v-else>
    <QBtn
      flat
      no-caps
      icon="mdi-arrow-left"
      :label="t('common.back', 'Wróć')"
      style="min-height: 44px"
      @click="selectedSong = null"
    />

    <h2 class="text-h5">{{ selectedSong.title }}</h2>

    <p v-if="selectedSong.category" class="text-body2 q-mb-sm">
      <strong>{{ selectedSong.category }}</strong>
    </p>
    <div v-if="selectedSong.tags?.length" class="row q-gutter-xs q-mb-md">
      <QChip v-for="tag in selectedSong.tags" :key="tag" outline size="sm" :label="`#${tag}`" />
    </div>

    <QCard v-if="uniqueChords.length" flat bordered class="q-pa-md q-mb-md">
      <div class="row q-gutter-md justify-center">
        <ChordDiagram
          v-for="chord in uniqueChords"
          :key="chord"
          :chord="chord"
          :fingers="dictionary[chord]?.fingers"
          :barres="dictionary[chord]?.barres"
          :instrument="instrument"
          @toggle="toggleInstrument"
        />
      </div>
    </QCard>

    <div class="row q-gutter-sm q-mb-sm">
      <QBtn
        flat
        no-caps
        icon="mdi-format-size"
        :label="`${fontSize}`"
        style="min-height: 44px"
        @click="fontSize = fontSize >= 20 ? 14 : fontSize + 2"
      />
    </div>

    <QCard flat bordered class="q-pa-md utd-song-sheet">
      <template v-for="(stanza, stanzaIndex) in stanzas" :key="stanzaIndex">
        <QSeparator v-if="stanzaIndex > 0" class="q-my-lg" />
        <section class="utd-stanza">
          <div v-for="(line, lineIndex) in stanza" :key="lineIndex" class="utd-line">
            <p class="utd-lyrics" :style="{ fontSize: `${fontSize}px` }">{{ line.text }}</p>
            <button
              v-if="chordsFor(line).length"
              type="button"
              :class="['utd-chords', 'utd-chord', $q.dark.isActive ? 'text-white' : 'text-accent']"
              :style="{ fontSize: `${Math.max(fontSize - 2, 12)}px` }"
              :aria-label="
                chordsFor(line)
                  .map((chord) => chord.name)
                  .join(' ')
              "
              @click="cycleChords"
            >
              {{
                chordsFor(line)
                  .map((chord) => chord.name)
                  .join(' ')
              }}
            </button>
            <span v-else class="utd-chords" :style="{ fontSize: `${Math.max(fontSize - 2, 12)}px` }" />
          </div>
        </section>
      </template>
    </QCard>
  </div>
</template>

<style scoped>
.utd-song-sheet {
  line-height: 1.7;
}
.utd-line {
  display: grid;
  grid-template-columns: 1fr minmax(64px, auto);
  gap: 12px;
  align-items: baseline;
}
.utd-line + .utd-line {
  margin-top: 10px;
}
.utd-chords {
  justify-self: end;
  text-align: right;
  line-height: 1.2;
  white-space: nowrap;
}
.utd-chord {
  appearance: none;
  background: none;
  border: 0;
  padding: 0;
  margin: 0;
  font: inherit;
  font-weight: 700;
  letter-spacing: 0.04em;
  line-height: 1.2;
  cursor: pointer;
  min-height: 44px;
  min-width: 44px;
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
