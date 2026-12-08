<script setup lang="ts">
/**
 * Widok utworu - tekst z akordami i diagramy chwytów (biblioteka svguitar).
 * Pieśń jest pobierana z serwera po `slug`; widok nie zależy od wcześniej
 * wczytanej listy śpiewnika.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { getActivePinia } from 'pinia'
import { useQuasar } from 'quasar'
import { useRoute } from 'vue-router'
import { describeChord, transposeChord } from '@ordynariat/ui'
import ChordDiagram from '@ordynariat/ui/ChordDiagram.vue'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import ShareSheet from '@/components/ShareSheet.vue'
import { notifyLater } from '@/app/notifyLater'
import { useClipboard } from '@ordynariat/ui'
import { buildPublicAppUrl } from '@/utils/publicLinks'
import { useFavoritesStore } from '@/stores/favorites'
import { useLibraryStore } from '@/stores/library'
import { useOfflineStore } from '@/stores/offline'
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

/** Przypinanie offline nie wymaga konta; bez Pinii (testy widoku) przycisk jest ukryty. */
const offline = getActivePinia() ? useOfflineStore() : null
const library = getActivePinia() ? useLibraryStore() : null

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
  if (!slug.value) {
    song.value = null
    loading.value = false
    return
  }
  const pilgrimageId = pilgrimage.active?.id || pilgrimage.activeId
  const current = ++requestId
  loading.value = true
  const repos = await session.loadRepos()
  const result = pilgrimageId
    ? await repos.songs.bySlug(pilgrimageId, slug.value)
    : await repos.songs.bySlugPublic(slug.value)
  if (current !== requestId) return
  if (result.ok) {
    song.value = result.data
  } else {
    // Offline: pokaż migawkę przypiętą przez użytkownika albo pozycję wczytaną na liście śpiewnika.
    const saved = offline?.savedSongs.find((entry) => entry.song.slug === slug.value)?.song
    const fromLibrary = library?.songs.items.find((entry) => entry.slug === slug.value)
    song.value = saved ?? fromLibrary ?? null
  }
  loading.value = false
}

watch([slug, () => pilgrimage.active?.id || pilgrimage.activeId], loadSong, { immediate: true })

const isFavorite = computed(() => (song.value ? favorites.isFavorite('song', song.value.id) : false))

const offlinePinned = computed(() => (song.value && offline ? offline.isSongPinned(song.value.slug) : false))

const toggleOffline = (): void => {
  if (!song.value || !offline) return
  if (offline.isSongPinned(song.value.slug)) {
    offline.unpinSong(song.value.slug)
    notifyLater({ type: 'positive', message: t('offline.removed') })
  } else {
    offline.pinSong(song.value)
    notifyLater({ type: 'positive', message: t('offline.saved') })
  }
}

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

/** Wspólny instrument dla wszystkich diagramów - klik w dowolny przełącza całość. */
const instrument = ref<'guitar' | 'ukulele'>('guitar')

const toggleInstrument = (): void => {
  instrument.value = instrument.value === 'guitar' ? 'ukulele' : 'guitar'
}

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
  shareUrl.value = buildPublicAppUrl(route.fullPath)
  shareOpen.value = true
}

const fontSize = ref(14)
const copied = ref(false)

const { copy: copyToClipboard } = useClipboard()

const copy = async (): Promise<void> => {
  if (!song.value) return
  const text = song.value.lines.map((line) => `${line.text} [${line.chords}]`).join('\n')
  const ok = await copyToClipboard(text, {
    successMessage: t('prayer.copied'),
    failureMessage: t('songbook.copyFailed'),
  })
  if (!ok) return
  copied.value = true
  window.setTimeout(() => (copied.value = false), 2000)
}

const toggleFavorite = async (): Promise<void> => {
  const id = pilgrimage.active?.id
  if (!song.value || !id) return
  await favorites.toggle(id, 'song', song.value.id)
}

const reportOpen = ref(false)
const reportMessage = ref('')
const reportBusy = ref(false)

const openReport = (): void => {
  reportMessage.value = ''
  reportOpen.value = true
}

const submitReport = async (): Promise<void> => {
  const message = reportMessage.value.trim()
  if (!song.value || !message) return
  reportBusy.value = true
  try {
    const repos = await session.loadRepos()
    const result = await repos.feedback.create({
      source: 'song_report',
      category: 'song_report',
      message,
      songSlug: song.value.slug,
      songTitle: song.value.title,
    })
    if (!result.ok) {
      notifyLater({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    reportOpen.value = false
    reportMessage.value = ''
    notifyLater({ type: 'positive', message: t('songbook.reportSent') })
  } catch {
    notifyLater({ type: 'negative', message: t('common.error') })
  } finally {
    reportBusy.value = false
  }
}
</script>

<template>
  <div class="q-layout-padding">
    <q-btn
      flat
      :color="actionColor"
      no-caps
      icon="mdi-arrow-left"
      :label="t('common.back')"
      :to="{ name: 'spiewnik' }"
      class="q-mb-sm utd-back-flush"
    />

    <ListSkeleton v-if="loading" :rows="5" />

    <template v-else-if="song">
      <h2 class="text-h5">{{ song.title }}</h2>

      <p class="text-body2">
        {{ t('songbook.category') }}: <strong>{{ song.category }}</strong>
      </p>
      <div v-if="song.tags?.length" class="row q-gutter-xs q-mb-md">
        <q-chip v-for="tag in song.tags" :key="tag" size="md" color="primary" text-color="white"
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
            :instrument="instrument"
            @toggle="toggleInstrument"
          />
        </div>
      </q-card>

      <q-card flat bordered class="q-pa-md q-mb-md utd-song-sheet">
        <template v-for="(stanza, stanzaIndex) in stanzas" :key="stanzaIndex">
          <q-separator v-if="stanzaIndex > 0" class="q-my-lg" />
          <section class="utd-stanza">
            <div v-for="(line, lineIndex) in stanza" :key="lineIndex" class="utd-line">
              <p class="utd-lyrics" :style="{ fontSize: `${fontSize}px` }">{{ line.text }}</p>
              <button
                v-if="chordsFor(line).length"
                type="button"
                :class="['utd-chords', 'utd-chord', $q.dark.isActive ? 'text-white' : 'text-accent']"
                :style="{ fontSize: `${Math.max(fontSize - 2, 12)}px` }"
                :aria-label="`${chordsFor(line)
                  .map((chord) => chord.name)
                  .join(' ')} — ${t('songbook.chordHint')}`"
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
      </q-card>

      <div class="row q-gutter-sm q-mt-md">
        <q-btn
          v-if="offline"
          outline
          :color="actionColor"
          no-caps
          :icon="offlinePinned ? 'mdi-cloud-check-outline' : 'mdi-download'"
          :aria-label="offlinePinned ? t('offline.saved') : t('offline.save')"
          class="utd-offline-btn"
          data-testid="song-offline-toggle"
          @click="toggleOffline"
        />
        <q-btn
          v-if="youtubeHref"
          outline
          :color="actionColor"
          no-caps
          icon="mdi-play-circle-outline"
          :href="youtubeHref"
          target="_blank"
          rel="noopener noreferrer"
          :aria-label="youtubeLabel"
          :label="t('songbook.youtube', 'YouTube')"
        />
        <q-btn
          outline
          :color="actionColor"
          no-caps
          icon="mdi-content-copy"
          :aria-label="copied ? t('prayer.copied') : t('songbook.copy')"
          @click="copy"
        />
        <q-btn
          outline
          :color="actionColor"
          no-caps
          icon="mdi-share-variant"
          :aria-label="t('prayer.share')"
          @click="openShare"
        />
        <q-btn
          v-if="session.isAuthenticated"
          outline
          :color="actionColor"
          no-caps
          :icon="isFavorite ? 'mdi-heart' : 'mdi-heart-outline'"
          :aria-label="isFavorite ? t('prayer.unfavorite') : t('prayer.favorite')"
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
        <q-btn
          outline
          color="warning"
          no-caps
          icon="mdi-flag-outline"
          data-testid="song-report-open"
          :label="t('songbook.report')"
          @click="openReport"
        />
      </div>
    </template>

    <EmptyState v-else icon="mdi-music-off" :title="t('songbook.noResults')" />
    <q-dialog v-model="reportOpen" position="bottom" transition-show="slide-up" transition-hide="slide-down">
      <q-card class="utd-report-sheet q-pa-md">
        <div class="row items-center justify-between q-mb-sm">
          <div class="text-subtitle1">{{ t('songbook.report') }}</div>
          <q-btn flat round icon="mdi-close" :aria-label="t('common.close')" @click="reportOpen = false" />
        </div>
        <p class="text-body2 text-grey-7">{{ t('songbook.reportHint') }}</p>
        <q-input
          v-model="reportMessage"
          data-testid="song-report-message"
          type="textarea"
          outlined
          autogrow
          :maxlength="10000"
          counter
          :label="t('songbook.report')"
        />
        <div class="row justify-end q-gutter-sm q-mt-md">
          <q-btn flat no-caps :label="t('common.cancel')" @click="reportOpen = false" />
          <q-btn
            color="warning"
            no-caps
            data-testid="song-report-submit"
            :disable="!reportMessage.trim()"
            :loading="reportBusy"
            :label="t('songbook.report')"
            @click="submitReport"
          />
        </div>
      </q-card>
    </q-dialog>
    <ShareSheet v-model="shareOpen" :title="song?.title ?? ''" :url="shareUrl" />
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
.utd-report-sheet {
  width: 100%;
  max-width: 560px;
  border-radius: 16px 16px 0 0;
}
.utd-offline-btn {
  min-height: 44px;
}
</style>
