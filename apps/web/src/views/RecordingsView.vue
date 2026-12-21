<script setup lang="ts">
/**
 * Nagrania audio (ADR-0069): kategorie pielgrzymki, odtwarzacz i pobieranie do trybu offline.
 * Stan odtwarzania trzyma `useAudioPlayer`; pobrane pliki leżą w cache `recordings-audio`.
 */
import { motion } from 'motion-v'
import { listItemVariants, listVariants } from '@ordynariat/ui/motion'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import type { Recording, RecordingCategory } from '@ordynariat/shared'
import { appStoragePrefix } from '@ordynariat/shared'
import RecordingPlayerBar from '@/features/recordings/RecordingPlayerBar.vue'
import { formatTime } from '@/features/recordings/formatTime'
import {
  downloadRecording,
  ensureRoomFor,
  isAvailableOffline,
  recordingsUsage,
  removeRecording,
  requestPersistence,
} from '@/features/recordings/offlineDownloads'
import { useAudioPlayer } from '@/features/recordings/useAudioPlayer'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

/** Nagranie gotowe do odtworzenia wraz z adresem audio (bez tokenu sesji). */
interface RecordingItem {
  recording: Recording
  src: string
}

interface RecordingGroup {
  category: RecordingCategory
  items: RecordingItem[]
}

const { t } = useI18n()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()

const groups = ref<RecordingGroup[]>([])
const loading = ref(false)
const error = ref('')
const storageError = ref('')
/** Czy nagranie jest w cache offline, po `recording.id`. */
const offline = ref<Record<string, boolean>>({})
/** Postęp pobierania 0..1 dla nagrań w trakcie pobierania. */
const progress = ref<Record<string, number>>({})
/** Miejsce zajęte przez pobrane nagrania (cache `recordings-audio`), w bajtach. */
const offlineUsage = ref(0)
/** Numer żądania - odpowiedź starej pielgrzymki nie nadpisze nowej listy. */
let requestId = 0

const pilgrimageId = computed(() => pilgrimage.active?.id || pilgrimage.activeId)
const playlist = computed(() => groups.value.flatMap((group) => group.items))

const POSITION_PREFIX = `${appStoragePrefix('web')}:recordings:position:`

/** Zapamiętuje pozycję odtwarzania, żeby wznowić po powrocie do nagrania. */
const savePosition = (trackId: string, seconds: number): void => {
  localStorage.setItem(`${POSITION_PREFIX}${trackId}`, String(Math.floor(seconds)))
}

const readPosition = (trackId: string): number | undefined => {
  const value = Number(localStorage.getItem(`${POSITION_PREFIX}${trackId}`))
  return Number.isFinite(value) && value > 0 ? value : undefined
}

const playNext = (): void => {
  const finishedId = current.value?.id
  if (finishedId) localStorage.removeItem(`${POSITION_PREFIX}${finishedId}`)
  const index = playlist.value.findIndex((item) => item.recording.id === finishedId)
  const next = playlist.value[index + 1]
  if (next) start(next)
}

const player = useAudioPlayer({ onProgress: savePosition, onEnded: playNext })
const { current, playing, currentTime, duration, rate } = player

const persistCurrent = (): void => {
  const track = current.value
  if (track && currentTime.value > 0) savePosition(track.id, currentTime.value)
}

const isPlaying = (item: RecordingItem): boolean => current.value?.id === item.recording.id && playing.value

/** Uruchamia nagranie od początku (albo od zapisanej pozycji). */
const start = (item: RecordingItem): void => {
  const trackId = item.recording.id
  player.load({ id: trackId, src: item.src, title: item.recording.title }, readPosition(trackId))
  void player.play()
}

const play = (item: RecordingItem): void => {
  if (current.value?.id === item.recording.id) {
    void player.toggle()
    return
  }
  persistCurrent()
  start(item)
}

const currentIndex = computed(() =>
  playlist.value.findIndex((item) => item.recording.id === current.value?.id),
)
const hasPrevious = computed(() => currentIndex.value > 0)
const hasNext = computed(() => currentIndex.value >= 0 && currentIndex.value < playlist.value.length - 1)

const playPrevious = (): void => {
  const item = playlist.value[currentIndex.value - 1]
  if (item) play(item)
}

const playFollowing = (): void => {
  const item = playlist.value[currentIndex.value + 1]
  if (item) play(item)
}

const meta = (recording: Recording): string => {
  const parts: string[] = []
  if (recording.durationS) parts.push(formatTime(recording.durationS))
  if (recording.sizeBytes) {
    parts.push(t('recordings.sizeMb', { size: (recording.sizeBytes / 1_000_000).toFixed(1) }))
  }
  return parts.join(' · ')
}

const refreshOffline = async (): Promise<void> => {
  const entries = await Promise.all(
    playlist.value.map(async (item) => [item.recording.id, await isAvailableOffline(item.src)] as const),
  )
  offline.value = Object.fromEntries(entries)
  offlineUsage.value = await recordingsUsage()
}

const loadRecordings = async (): Promise<void> => {
  // Gość widzi bramkę logowania - żadnych żądań do API.
  if (!session.isAuthenticated || !pilgrimageId.value) {
    groups.value = []
    error.value = ''
    loading.value = false
    player.stop()
    return
  }
  const id = pilgrimageId.value
  const request = ++requestId
  loading.value = true
  error.value = ''
  try {
    const repos = await session.loadRepos()
    // `fresh: true` - nagrania dochodzą w trakcie pielgrzymki; bez sieci repo zwraca ostatnią wersję.
    const categories = await repos.recordings.listCategories(id, { fresh: true })
    if (request !== requestId) return
    if (!categories.ok) {
      error.value = categories.error.message || t('common.error')
      return
    }
    const lists = await Promise.all(
      categories.data.map((category) => repos.recordings.listRecordings(category.id, { fresh: true })),
    )
    if (request !== requestId) return
    const next: RecordingGroup[] = []
    categories.data.forEach((category, index) => {
      const list = lists[index]
      if (!list?.ok) return
      const items = list.data
        .filter((recording) => recording.status === 'ready')
        .flatMap((recording) => {
          const src = repos.recordings.audioUrl(recording)
          return src ? [{ recording, src }] : []
        })
      if (items.length > 0) next.push({ category, items })
    })
    groups.value = next
    // Błąd Cache Storage nie może ukryć listy nagrań.
    try {
      await refreshOffline()
    } catch {
      offline.value = {}
      offlineUsage.value = 0
    }
  } catch {
    if (request === requestId) error.value = t('common.error')
  } finally {
    if (request === requestId) loading.value = false
  }
}

const download = async (item: RecordingItem): Promise<void> => {
  const id = item.recording.id
  if (progress.value[id] !== undefined) return
  storageError.value = ''
  if (!(await ensureRoomFor(item.recording.sizeBytes ?? 0))) {
    storageError.value = t('recordings.noSpace')
    return
  }
  void requestPersistence()
  progress.value = { ...progress.value, [id]: 0 }
  try {
    await downloadRecording(item.src, {
      onProgress: (ratio) => {
        progress.value = { ...progress.value, [id]: ratio }
      },
    })
    offline.value = { ...offline.value, [id]: true }
    offlineUsage.value = await recordingsUsage()
  } catch {
    storageError.value = t('recordings.downloadFailed')
  } finally {
    progress.value = Object.fromEntries(Object.entries(progress.value).filter(([key]) => key !== id))
  }
}

/** Pobiera całą kategorię po kolei; nieudane nagranie nie przerywa reszty. */
const downloadCategory = async (group: RecordingGroup): Promise<void> => {
  for (const item of group.items) {
    if (offline.value[item.recording.id]) continue
    await download(item)
  }
}

const removeOffline = async (item: RecordingItem): Promise<void> => {
  await removeRecording(item.src)
  offline.value = { ...offline.value, [item.recording.id]: false }
  offlineUsage.value = await recordingsUsage()
}

watch([pilgrimageId, () => session.isAuthenticated], () => void loadRecordings(), { immediate: true })

onBeforeUnmount(() => {
  persistCurrent()
  player.dispose()
})
</script>

<template>
  <div class="q-layout-padding recordings-page" data-testid="recordings-page">
    <h1 class="text-h5 q-mb-md">{{ t('recordings.title') }}</h1>
    <p
      v-if="offlineUsage > 0"
      class="text-caption text-grey-7 q-mb-md"
      data-testid="recordings-offline-usage"
    >
      {{ t('recordings.offlineUsage', { size: (offlineUsage / 1_000_000).toFixed(1) }) }}
    </p>

    <q-banner v-if="error" class="bg-negative text-white q-mb-md" role="alert" data-testid="recordings-error">
      <div class="row items-center justify-between q-gutter-sm">
        <span>{{ error }}</span>
        <q-btn
          unelevated
          no-caps
          color="primary"
          class="touch-target"
          :label="t('recordings.retry')"
          data-testid="recordings-retry"
          @click="loadRecordings"
        />
      </div>
    </q-banner>
    <q-banner
      v-if="storageError"
      class="bg-warning text-black q-mb-md"
      role="alert"
      data-testid="recordings-storage-error"
    >
      {{ storageError }}
    </q-banner>

    <ListSkeleton v-if="loading && groups.length === 0" :rows="3" />
    <EmptyState
      v-else-if="!loading && groups.length === 0 && !error"
      icon="mdi-headphones"
      :title="t('recordings.empty')"
      data-testid="recordings-empty"
    />

    <motion.div v-else :variants="listVariants" initial="hidden" animate="visible">
      <motion.section
        v-for="group in groups"
        :key="group.category.id"
        class="q-mb-lg"
        :variants="listItemVariants"
        :data-testid="`recording-category-${group.category.id}`"
      >
        <div class="row items-center justify-between q-mb-sm q-gutter-x-sm">
          <h2 class="text-subtitle1 text-weight-bold" style="min-width: 0">{{ group.category.name }}</h2>
          <q-btn
            v-if="group.items.some((item) => !offline[item.recording.id])"
            flat
            no-caps
            color="primary"
            icon="mdi-download-outline"
            class="touch-target"
            :label="t('recordings.downloadCategory')"
            :aria-label="`${t('recordings.downloadCategory')}: ${group.category.name}`"
            :disable="group.items.some((item) => progress[item.recording.id] !== undefined)"
            :data-testid="`recording-category-download-${group.category.id}`"
            @click="downloadCategory(group)"
          />
          <q-chip
            v-else
            icon="mdi-check-circle"
            color="positive"
            text-color="white"
            :label="t('recordings.categoryOffline')"
            :data-testid="`recording-category-offline-${group.category.id}`"
          />
        </div>
        <q-list bordered separator>
          <q-item
            v-for="item in group.items"
            :key="item.recording.id"
            :data-testid="`recording-item-${item.recording.id}`"
          >
            <q-item-section avatar>
              <q-btn
                round
                flat
                class="touch-target"
                :icon="isPlaying(item) ? 'mdi-pause' : 'mdi-play'"
                :aria-label="`${isPlaying(item) ? t('recordings.pause') : t('recordings.play')}: ${item.recording.title}`"
                data-testid="recording-play"
                @click="play(item)"
              />
            </q-item-section>
            <q-item-section>
              <q-item-label class="text-weight-medium">{{ item.recording.title }}</q-item-label>
              <q-item-label v-if="meta(item.recording)" caption>{{ meta(item.recording) }}</q-item-label>
              <q-linear-progress
                v-if="progress[item.recording.id] !== undefined"
                :value="progress[item.recording.id]"
                class="q-mt-xs"
                data-testid="recording-download-progress"
              />
            </q-item-section>
            <q-item-section side>
              <q-btn
                v-if="offline[item.recording.id]"
                round
                flat
                color="positive"
                class="touch-target"
                icon="mdi-check-circle"
                :aria-label="t('recordings.removeOffline')"
                data-testid="recording-offline"
                @click="removeOffline(item)"
              />
              <q-btn
                v-else
                round
                flat
                class="touch-target"
                icon="mdi-download-outline"
                :aria-label="t('recordings.download')"
                :disable="progress[item.recording.id] !== undefined"
                data-testid="recording-download"
                @click="download(item)"
              />
            </q-item-section>
          </q-item>
        </q-list>
      </motion.section>
    </motion.div>

    <RecordingPlayerBar
      v-if="current"
      :title="current.title"
      :playing="playing"
      :current-time="currentTime"
      :duration="duration"
      :rate="rate"
      :has-previous="hasPrevious"
      :has-next="hasNext"
      @toggle="player.toggle()"
      @seek="player.seek"
      @set-rate="player.setRate"
      @previous="playPrevious"
      @next="playFollowing"
    />
  </div>
</template>

<style scoped>
.touch-target {
  min-width: 44px;
  min-height: 44px;
}
</style>
