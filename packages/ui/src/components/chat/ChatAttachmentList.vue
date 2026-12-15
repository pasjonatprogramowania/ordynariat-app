<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import {
  QAvatar,
  QBadge,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  Notify,
  QIcon,
  QImg,
  QSlider,
  QSpinner,
  QSpace,
  QToolbar,
  QToolbarTitle,
} from 'quasar'
import type { ChatMessage, EncryptedFileMeta } from '@ordynariat/shared'
import {
  isPreviewImage,
  type ChatFileDecryptor,
  type ChatFileState,
} from '../../composables/useChatFileDecryptor.js'
import { isCordovaApp, shareFile } from '@ordynariat/shared/cordova/files'
import { downloadImageAsPng } from '../../utils/image.js'
import {
  attachmentEntries,
  attachmentEntryKind,
  attachmentExtension,
  classifyAttachmentKind,
  displayAttachmentName,
  hasLockedAttachments,
  type ChatAttachmentKind,
} from '../../utils/chat.js'

export interface ChatResolvedAttachmentItem {
  key: string
  message: ChatMessage
  file: string
  url: string
  kind: ChatAttachmentKind
  cleanName: string
  ext: string
  /** Załącznik E2E: `url` zdjęcia to miniatura, pełny plik przez `fileDecryptor` przy otwarciu. */
  meta?: EncryptedFileMeta
}

const props = withDefaults(
  defineProps<{
    message?: ChatMessage
    fileUrlResolver?: (msg: ChatMessage, filename: string) => string
    /** Załączniki E2E (ADR-0062): odszyfrowanie do `objectURL`. */
    fileDecryptor?: ChatFileDecryptor
    /** `grid` — kwadratowe kafelki (zakładka Media); `list` — karty przy wiadomości. */
    layout?: 'list' | 'grid'
    items?: Array<{
      message: ChatMessage
      file: string
      url: string
      kind?: ChatAttachmentKind
      meta?: EncryptedFileMeta
    }>
  }>(),
  {
    layout: 'list',
    message: undefined,
    fileUrlResolver: undefined,
    fileDecryptor: undefined,
    items: () => [],
  },
)

const resolvedItems = computed<ChatResolvedAttachmentItem[]>(() => {
  if (props.items && props.items.length > 0) {
    return props.items
      .filter((entry) => Boolean(entry.url))
      .map((entry, idx) => {
        const kind = entry.kind || classifyAttachmentKind(entry.file, '', entry.message.type)
        return {
          key: `${entry.message.id}:${entry.file}:${idx}`,
          message: entry.message,
          file: entry.file,
          url: entry.url,
          kind,
          cleanName: entry.meta ? entry.meta.name : displayAttachmentName(entry.file),
          ext: attachmentExtension(entry.file),
          meta: entry.meta,
        }
      })
  }
  const msg = props.message
  if (!msg || !msg.attachments?.length) return []
  const decryptor = props.fileDecryptor
  // Zdjęcie E2E w wiadomości: najpierw miniatura, pełny plik przy otwarciu.
  const preview = decryptor && {
    url: (m: ChatMessage, meta: EncryptedFileMeta) =>
      isPreviewImage(meta) ? decryptor.thumbUrl(m, meta) : decryptor.url(m, meta),
  }
  return attachmentEntries(msg, props.fileUrlResolver, preview || undefined)
    .map((entry, idx) => ({
      key: `${msg.id}:${entry.meta?.id ?? entry.file}:${idx}`,
      message: msg,
      file: entry.file,
      url: entry.url,
      kind: attachmentEntryKind(entry, msg.type),
      cleanName: entry.meta ? entry.meta.name : displayAttachmentName(entry.file),
      ext: attachmentExtension(entry.file),
      meta: entry.meta,
    }))
    .filter((entry) => Boolean(entry.url))
})

/** Załączniki E2E jeszcze nieodszyfrowane (duże pliki na żądanie, w toku, błąd). */
const pendingItems = computed(() => {
  const msg = props.message
  const decryptor = props.fileDecryptor
  if (!msg?.encryptedFiles?.length || props.items.length > 0) return []
  return msg.encryptedFiles
    .map((meta) => {
      const ready = decryptor
        ? isPreviewImage(meta)
          ? decryptor.thumbUrl(msg, meta)
          : decryptor.url(msg, meta)
        : ''
      const state: ChatFileState = decryptor ? decryptor.state(msg, meta) : 'error'
      return { key: `${msg.id}:${meta.id}`, meta, ready, state }
    })
    .filter((p) => !p.ready)
})

const lockedAttachments = computed(() => Boolean(props.message && hasLockedAttachments(props.message)))

const formatSize = (bytes: number): string =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} kB`

function decryptPending(meta: EncryptedFileMeta): void {
  if (props.message) props.fileDecryptor?.request(props.message, meta)
}

const imageItems = computed(() => resolvedItems.value.filter((item) => item.kind === 'image'))

const pdfDialogOpen = ref(false)
const openActionsKey = ref<string | null>(null)
const closeAndOpenPdf = (item: Parameters<typeof openPdf>[0]): void => {
  openActionsKey.value = null
  openPdf(item)
}
const activePdf = ref<{ url: string; name: string } | null>(null)

const imageDialogOpen = ref(false)
const activeImage = ref<{
  url: string
  name: string
  message?: ChatMessage
  meta?: EncryptedFileMeta
} | null>(null)
/** Zdjęcie E2E: pełny plik, gdy gotowy; do tego czasu miniatura. */
const activeImageUrl = computed(() => {
  const img = activeImage.value
  const decryptor = props.fileDecryptor
  if (!img) return ''
  return img.meta && img.message && decryptor ? decryptor.url(img.message, img.meta) || img.url : img.url
})
const activeImageState = computed<ChatFileState>(() => {
  const img = activeImage.value
  const decryptor = props.fileDecryptor
  return img?.meta && img.message && decryptor ? decryptor.state(img.message, img.meta) : 'ready'
})

const videoDialogOpen = ref(false)
const activeVideo = ref<{ url: string; name: string } | null>(null)

function openPdf(item: ChatResolvedAttachmentItem): void {
  activePdf.value = { url: item.url, name: item.cleanName }
  pdfDialogOpen.value = true
}

function openImage(item: ChatResolvedAttachmentItem): void {
  if (item.meta) props.fileDecryptor?.request(item.message, item.meta)
  activeImage.value = { url: item.url, name: item.cleanName, message: item.message, meta: item.meta }
  imageDialogOpen.value = true
}

/** Pobranie zdjęcia: WebP konwertujemy do PNG, pozostałe formaty pobieramy bez zmian. */
const downloadActiveImage = async (): Promise<void> => {
  const img = activeImage.value
  if (!img) return
  // E2E: pobieramy dopiero pełny plik, nigdy miniaturę pod nazwą oryginału.
  if (activeImageState.value !== 'ready') {
    if (activeImageState.value === 'error' && img.message && img.meta) {
      props.fileDecryptor?.request(img.message, img.meta)
    }
    return
  }
  const url = activeImageUrl.value
  if (isCordova.value && url.startsWith('blob:')) {
    await shareOnDevice(url, img.name)
    return
  }
  if (/\.webp$/i.test(img.name)) {
    await downloadImageAsPng(url, img.name)
    return
  }
  const a = document.createElement('a')
  a.href = url
  a.download = img.name
  a.target = '_blank'
  a.rel = 'noopener'
  a.click()
}

const isCordova = computed(() => isCordovaApp())
/** WebKit dziedziczy `frame-ancestors 'none'` na dokumenty blob: i blokuje podgląd PDF w iframe. */
const isWebKit = computed(() => {
  if (typeof navigator === 'undefined') return false
  return /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Android/.test(navigator.userAgent)
})
const pdfFrameBlocked = computed(
  () => isCordova.value || (isWebKit.value && Boolean(activePdf.value?.url.startsWith('blob:'))),
)

/**
 * Cordova: WebView nie ma `DownloadListener`, więc link `blob:` (załącznik E2E) nic nie robi.
 * Odszyfrowany plik zapisujemy arkuszem udostępniania; brak wsparcia = jawny komunikat.
 */
async function shareOnDevice(url: string, name: string): Promise<void> {
  const blob = props.fileDecryptor?.blobFor(url)
  const result = blob ? await shareFile(name, blob) : 'unsupported'
  if (result === 'unsupported' || result === 'failed') {
    Notify.create({
      type: 'warning',
      message: 'Nie udało się zapisać pliku na tym telefonie. Otwórz czat w przeglądarce, aby go pobrać.',
    })
  }
}

/** Kliknięcie „Pobierz”/„Otwórz” przy linku `blob:` w Cordovie; poza Cordovą zwykły link. */
function saveOnDevice(ev: Event, url: string, name: string): void {
  if (!isCordova.value || !url.startsWith('blob:')) return
  ev.preventDefault()
  void shareOnDevice(url, name)
}

function openVideo(item: ChatResolvedAttachmentItem): void {
  activeVideo.value = { url: item.url, name: item.cleanName }
  videoDialogOpen.value = true
}

interface AudioPlaybackState {
  playing: boolean
  currentTime: number
  duration: number
}

const audioElements = new Map<string, HTMLAudioElement>()
const audioStates = reactive<Record<string, AudioPlaybackState>>({})

function ensureAudioState(key: string): AudioPlaybackState {
  if (!audioStates[key]) {
    audioStates[key] = { playing: false, currentTime: 0, duration: 0 }
  }
  return audioStates[key]!
}

function setAudioRef(key: string, el: unknown): void {
  if (el instanceof HTMLAudioElement) {
    audioElements.set(key, el)
    ensureAudioState(key)
  } else {
    audioElements.delete(key)
  }
}

function onAudioMeta(key: string): void {
  const el = audioElements.get(key)
  const st = ensureAudioState(key)
  if (el && Number.isFinite(el.duration) && el.duration > 0) {
    st.duration = el.duration
  }
}

function onAudioTime(key: string): void {
  const el = audioElements.get(key)
  const st = ensureAudioState(key)
  if (el) {
    st.currentTime = el.currentTime || 0
    if (Number.isFinite(el.duration) && el.duration > 0) {
      st.duration = el.duration
    }
  }
}

function onAudioPlay(key: string): void {
  ensureAudioState(key).playing = true
}

function onAudioPause(key: string): void {
  ensureAudioState(key).playing = false
}

function onAudioEnded(key: string): void {
  const st = ensureAudioState(key)
  st.playing = false
  st.currentTime = 0
}

async function toggleAudio(key: string): Promise<void> {
  const el = audioElements.get(key)
  const st = ensureAudioState(key)
  if (!el) return
  if (st.playing) {
    el.pause()
    st.playing = false
    return
  }
  for (const [otherKey, otherEl] of audioElements.entries()) {
    if (otherKey !== key && !otherEl.paused) {
      otherEl.pause()
      ensureAudioState(otherKey).playing = false
    }
  }
  try {
    await el.play()
    st.playing = true
  } catch {
    st.playing = false
  }
}

function seekAudio(key: string, val: number | null): void {
  if (val === null || !Number.isFinite(val)) return
  const el = audioElements.get(key)
  const st = ensureAudioState(key)
  st.currentTime = val
  if (el) {
    try {
      el.currentTime = val
    } catch {
      // Ignoruj w środowisku JSDOM bez załadowanego strumienia
    }
  }
}

function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`
}

onBeforeUnmount(() => {
  for (const el of audioElements.values()) {
    try {
      el.pause()
    } catch {
      // Ignoruj
    }
  }
  audioElements.clear()
})
</script>

<template>
  <div
    v-if="resolvedItems.length > 0 || pendingItems.length > 0 || lockedAttachments"
    class="chat-attachments-list column q-gutter-y-xs q-my-xs"
  >
    <div
      v-for="p in pendingItems"
      :key="p.key"
      class="chat-att-pending row items-center no-wrap q-gutter-x-sm"
      data-testid="chat-att-pending"
    >
      <QIcon name="mdi-lock-outline" size="24px" aria-hidden="true" />
      <div class="col ellipsis">
        {{ p.meta.name }} <span class="text-caption">· {{ formatSize(p.meta.size) }}</span>
      </div>
      <QSpinner v-if="p.state === 'loading'" size="24px" role="status" aria-label="Odszyfrowywanie" />
      <QBtn
        v-else
        flat
        no-caps
        class="chat-att-pending-btn"
        :label="p.state === 'error' ? 'Spróbuj ponownie' : 'Odszyfruj'"
        data-testid="chat-att-decrypt"
        @click.stop="decryptPending(p.meta)"
      />
    </div>
    <div
      v-if="lockedAttachments"
      class="chat-att-locked row items-center q-gutter-x-sm"
      data-testid="chat-att-locked"
    >
      <QIcon name="mdi-lock-outline" size="20px" aria-hidden="true" />
      <span class="text-caption">Załącznik zaszyfrowany — brak klucza na tym urządzeniu.</span>
    </div>
    <!-- Media: kwadratowe kafelki 1:1, niezależne od szerokości ekranu -->
    <div v-if="layout === 'grid'" class="chat-media-grid" data-testid="chat-media-grid">
      <button
        v-for="item in resolvedItems"
        :key="item.key"
        type="button"
        class="chat-media-tile"
        :data-testid="item.kind === 'video' ? 'chat-media-tile-video' : 'chat-media-tile-image'"
        :aria-label="item.cleanName"
        @click.stop="item.kind === 'video' ? openVideo(item) : openImage(item)"
      >
        <img
          v-if="item.kind === 'image'"
          :src="item.url"
          :alt="item.cleanName"
          class="chat-media-thumb"
          loading="lazy"
          decoding="async"
        />
        <template v-else>
          <video :src="item.url" preload="metadata" muted playsinline class="chat-media-thumb" />
          <span class="chat-media-play"><QIcon name="mdi-play-circle" size="32px" /></span>
        </template>
      </button>
    </div>

    <template v-else>
      <div
        v-if="imageItems.length > 1 && !items"
        class="chat-att-album"
        :class="`chat-att-album--${Math.min(imageItems.length, 4)}`"
        data-testid="chat-att-album"
      >
        <button
          v-for="img in imageItems"
          :key="img.key"
          type="button"
          class="chat-att-album-cell"
          :aria-label="img.cleanName"
          @click.stop="openImage(img)"
        >
          <img :src="img.url" :alt="img.cleanName" loading="lazy" decoding="async" />
        </button>
      </div>
      <template v-for="item in resolvedItems" :key="item.key">
        <!-- PDF -->
        <QCard
          v-if="item.kind === 'pdf'"
          flat
          bordered
          class="chat-att-card chat-att-pdf"
          data-testid="chat-att-pdf"
        >
          <QCardSection class="row items-center no-wrap q-pa-sm q-gutter-x-sm">
            <QAvatar icon="mdi-file-pdf-box" color="negative" text-color="white" size="36px" rounded />
            <div class="col ellipsis">
              <div class="text-body2 text-weight-medium ellipsis" :title="item.cleanName">
                {{ item.cleanName }}
              </div>
              <div class="row items-center q-gutter-x-xs">
                <QBadge color="negative" outline label="PDF" />
                <span class="text-caption">Dokument PDF</span>
              </div>
            </div>
            <div class="chat-att-actions" @click.stop>
              <QBtn
                flat
                dense
                round
                icon="mdi-dots-vertical"
                data-testid="chat-pdf-actions-btn"
                aria-label="Opcje załącznika PDF"
                @click="openActionsKey = openActionsKey === item.key ? null : item.key"
              />
              <div v-if="openActionsKey === item.key" class="chat-att-menu" role="menu">
                <button
                  type="button"
                  class="chat-att-menu-item"
                  data-testid="chat-pdf-preview-btn"
                  @click="closeAndOpenPdf(item)"
                >
                  <QIcon name="mdi-eye-outline" size="18px" />
                  <span>Podgląd</span>
                </button>
                <a
                  class="chat-att-menu-item"
                  :href="item.url"
                  :download="item.cleanName"
                  target="_blank"
                  rel="noopener"
                  data-testid="chat-pdf-download-btn"
                  @click="saveOnDevice($event, item.url, item.cleanName)"
                >
                  <QIcon name="mdi-download" size="18px" />
                  <span>Pobierz</span>
                </a>
              </div>
            </div>
          </QCardSection>
        </QCard>

        <!-- IMAGE (podgląd + Lightbox QDialog); w liście plików każdy obraz osobno -->
        <QCard
          v-else-if="item.kind === 'image' && (items || imageItems.length === 1)"
          flat
          bordered
          class="chat-att-card chat-att-image cursor-pointer overflow-hidden"
          data-testid="chat-att-image"
          @click.stop="openImage(item)"
        >
          <div class="relative-position">
            <img
              :src="item.url"
              :alt="item.cleanName"
              class="chat-att-image-thumb"
              loading="lazy"
              decoding="async"
            />
            <div
              class="absolute-bottom text-caption row items-center justify-between no-wrap q-px-sm q-py-xs"
            >
              <span class="ellipsis">{{ item.cleanName }}</span>
              <QIcon name="mdi-fullscreen" size="16px" />
            </div>
          </div>
        </QCard>

        <!-- VIDEO (Quasar QCard + natywny odtwarzacz + pełny ekran QDialog) -->
        <QCard
          v-else-if="item.kind === 'video'"
          flat
          bordered
          class="chat-att-card chat-att-video overflow-hidden"
          data-testid="chat-att-video"
        >
          <video
            :src="item.url"
            controls
            controlslist="nofullscreen"
            disablepictureinpicture
            playsinline
            preload="metadata"
            class="chat-video-el full-width block"
            @dblclick.prevent
          />
          <QCardActions align="between" class="q-px-sm q-py-xs no-wrap">
            <div class="row items-center no-wrap col ellipsis q-gutter-x-xs">
              <QIcon name="mdi-video-outline" size="18px" />
              <span class="text-caption ellipsis" :title="item.cleanName">{{ item.cleanName }}</span>
            </div>
            <div class="row items-center no-wrap">
              <QBtn
                flat
                dense
                round
                size="sm"
                icon="mdi-fullscreen"
                data-testid="chat-video-preview-btn"
                aria-label="Powiększ wideo"
                @click.stop="openVideo(item)"
              />
              <QBtn
                flat
                dense
                round
                size="sm"
                icon="mdi-download"
                :href="item.url"
                :download="item.cleanName"
                target="_blank"
                rel="noopener"
                aria-label="Pobierz wideo"
                @click="saveOnDevice($event, item.url, item.cleanName)"
              />
            </div>
          </QCardActions>
        </QCard>

        <!-- AUDIO (Quasar QCard + QBtn play/pause + QSlider + czas) -->
        <QCard
          v-else-if="item.kind === 'audio'"
          flat
          bordered
          class="chat-att-card chat-att-audio"
          data-testid="chat-att-audio"
          @pointerdown.stop
          @pointermove.stop
          @pointerup.stop
          @pointercancel.stop
          @touchstart.stop
          @touchmove.stop
          @touchend.stop
          @touchcancel.stop
        >
          <audio
            :ref="(el) => setAudioRef(item.key, el)"
            :src="item.url"
            preload="metadata"
            @loadedmetadata="onAudioMeta(item.key)"
            @timeupdate="onAudioTime(item.key)"
            @play="onAudioPlay(item.key)"
            @pause="onAudioPause(item.key)"
            @ended="onAudioEnded(item.key)"
          />
          <QCardSection class="row items-center no-wrap q-pa-sm q-gutter-x-sm">
            <QBtn
              round
              unelevated
              color="primary"
              size="md"
              :icon="ensureAudioState(item.key).playing ? 'mdi-pause' : 'mdi-play'"
              :aria-label="ensureAudioState(item.key).playing ? 'Wstrzymaj nagranie' : 'Odtwórz nagranie'"
              data-testid="chat-audio-toggle"
              @click.stop="toggleAudio(item.key)"
            />
            <div class="col chat-att-audio-main">
              <div class="text-body2 text-weight-medium ellipsis" :title="item.cleanName">
                {{ item.cleanName }}
              </div>
              <div class="row items-center no-wrap">
                <QSlider
                  class="col"
                  :model-value="ensureAudioState(item.key).currentTime"
                  :min="0"
                  :max="Math.max(ensureAudioState(item.key).duration, 1)"
                  :step="0.1"
                  color="primary"
                  thumb-size="20px"
                  aria-label="Postęp nagrania audio"
                  @update:model-value="(v) => seekAudio(item.key, v)"
                />
                <span class="chat-att-audio-time text-caption q-ml-sm">
                  {{ formatAudioTime(ensureAudioState(item.key).currentTime) }} /
                  {{ formatAudioTime(ensureAudioState(item.key).duration) }}
                </span>
              </div>
            </div>
            <QBtn
              flat
              round
              size="md"
              icon="mdi-download"
              :href="item.url"
              :download="item.cleanName"
              target="_blank"
              rel="noopener"
              aria-label="Pobierz nagranie audio"
              @click="saveOnDevice($event, item.url, item.cleanName)"
            />
          </QCardSection>
        </QCard>

        <!-- POZOSTAŁE PLIKI (DOCX, XLSX, GPX, ZIP, TXT, dowolny format) -->
        <QCard v-else flat bordered class="chat-att-card chat-att-file" data-testid="chat-att-file">
          <QCardSection class="row items-center no-wrap q-pa-sm q-gutter-x-sm">
            <QAvatar
              icon="mdi-file-document-outline"
              color="primary"
              text-color="white"
              size="36px"
              rounded
            />
            <div class="col ellipsis">
              <div class="text-body2 text-weight-medium ellipsis" :title="item.cleanName">
                {{ item.cleanName }}
              </div>
              <QBadge outline color="primary" :label="item.ext" />
            </div>
            <QBtn
              flat
              dense
              round
              icon="mdi-download"
              :href="item.url"
              :download="item.cleanName"
              target="_blank"
              rel="noopener"
              aria-label="Pobierz plik"
              data-testid="chat-file-download-btn"
              @click="saveOnDevice($event, item.url, item.cleanName)"
            />
          </QCardSection>
        </QCard>
      </template>
    </template>

    <!-- Dialog podglądu PDF (Quasar QDialog + iframe) -->
    <QDialog v-model="pdfDialogOpen" full-width full-height>
      <QCard v-if="activePdf" class="column full-height" data-testid="chat-pdf-dialog">
        <QToolbar class="bg-primary text-white">
          <QIcon name="mdi-file-pdf-box" size="22px" class="q-mr-sm" />
          <QToolbarTitle class="text-subtitle1 ellipsis">{{ activePdf.name }}</QToolbarTitle>
          <QBtn
            flat
            dense
            no-caps
            icon="mdi-open-in-new"
            label="Otwórz"
            :href="activePdf.url"
            target="_blank"
            rel="noopener"
            @click="saveOnDevice($event, activePdf.url, activePdf.name)"
          />
          <QBtn
            flat
            dense
            no-caps
            icon="mdi-download"
            label="Pobierz"
            :href="activePdf.url"
            :download="activePdf.name"
            target="_blank"
            rel="noopener"
            @click="saveOnDevice($event, activePdf.url, activePdf.name)"
          />
          <QBtn
            flat
            round
            dense
            icon="mdi-close"
            aria-label="Zamknij podgląd PDF"
            @click="pdfDialogOpen = false"
          />
        </QToolbar>
        <QCardSection class="col q-pa-none">
          <iframe
            v-if="!pdfFrameBlocked"
            :src="activePdf.url"
            :title="activePdf.name"
            class="chat-pdf-frame full-width full-height"
          />
          <div v-else class="column items-center justify-center full-height q-pa-lg text-center q-gutter-md">
            <QIcon name="mdi-file-pdf-box" size="64px" color="negative" />
            <div class="text-body1">
              <template v-if="isCordova"
                >Podgląd PDF otwiera się w przeglądarce systemowej telefonu. Użyj przycisków „Otwórz” lub
                „Pobierz” na górze.</template
              >
              <template v-else
                >Podgląd PDF nie jest dostępny w tym oknie na tym urządzeniu. Użyj przycisków „Otwórz” lub
                „Pobierz” na górze.</template
              >
            </div>
          </div>
        </QCardSection>
      </QCard>
    </QDialog>

    <!-- Dialog Lightbox zdjęcia (Quasar QDialog + QImg) -->
    <QDialog v-model="imageDialogOpen">
      <QCard
        v-if="activeImage"
        style="width: min(92vw, 960px); max-width: 96vw"
        data-testid="chat-image-dialog"
      >
        <QToolbar class="bg-primary text-white">
          <QIcon name="mdi-image-outline" size="20px" class="q-mr-sm" />
          <QToolbarTitle class="text-subtitle2 ellipsis">{{ activeImage.name }}</QToolbarTitle>
          <QSpace />
          <QBtn
            flat
            dense
            no-caps
            icon="mdi-download"
            :label="activeImageState === 'error' ? 'Spróbuj ponownie' : 'Pobierz'"
            :loading="activeImageState === 'loading'"
            data-testid="chat-image-download-btn"
            @click="downloadActiveImage"
          />
          <QBtn
            flat
            round
            dense
            icon="mdi-close"
            aria-label="Zamknij podgląd zdjęcia"
            @click="imageDialogOpen = false"
          />
        </QToolbar>
        <QCardSection class="q-pa-sm flex flex-center">
          <QImg
            :src="activeImageUrl"
            :alt="activeImage.name"
            fit="contain"
            style="max-height: 78vh; width: 100%"
          />
        </QCardSection>
      </QCard>
    </QDialog>

    <!-- Dialog pełnoekranowego wideo (Quasar QDialog + video) -->
    <QDialog v-model="videoDialogOpen">
      <QCard
        v-if="activeVideo"
        style="width: min(92vw, 960px); max-width: 96vw"
        data-testid="chat-video-dialog"
      >
        <QToolbar class="bg-primary text-white">
          <QIcon name="mdi-video-outline" size="20px" class="q-mr-sm" />
          <QToolbarTitle class="text-subtitle2 ellipsis">{{ activeVideo.name }}</QToolbarTitle>
          <QSpace />
          <QBtn
            flat
            dense
            no-caps
            icon="mdi-download"
            label="Pobierz"
            :href="activeVideo.url"
            :download="activeVideo.name"
            target="_blank"
            rel="noopener"
            @click="saveOnDevice($event, activeVideo.url, activeVideo.name)"
          />
          <QBtn
            flat
            round
            dense
            icon="mdi-close"
            aria-label="Zamknij podgląd wideo"
            @click="videoDialogOpen = false"
          />
        </QToolbar>
        <QCardSection class="q-pa-sm">
          <video
            :src="activeVideo.url"
            controls
            autoplay
            playsinline
            class="full-width block"
            style="max-height: 78vh"
          />
        </QCardSection>
      </QCard>
    </QDialog>
  </div>
</template>
