<script setup lang="ts">
/** Podgląd dokumentów pielgrzymki w panelu organizatora - tylko odczyt. */
import type { PilgrimageDocument } from '@ordynariat/shared'
import {
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QDialog,
  QIcon,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
} from 'quasar'
import { ref } from 'vue'
import EmptyState from '../EmptyState.vue'
import ListSkeleton from '../ListSkeleton.vue'
import { useChatText } from '../chat/useChatText.js'

const props = withDefaults(
  defineProps<{
    documents: PilgrimageDocument[]
    resolveDocUrl: (doc: PilgrimageDocument) => string | undefined
    loading?: boolean
    emptyTitle: string
    pickupHint?: string
  }>(),
  { loading: false, pickupHint: '' },
)

const { t } = useChatText()
const previewDoc = ref<PilgrimageDocument | null>(null)

const cleanExt = (url?: string): string => {
  if (!url) return ''
  const path = url.split(/[?#]/)[0]?.toLowerCase() ?? ''
  const lastSegment = path.split('/').pop() ?? ''
  return lastSegment.includes('.') ? (lastSegment.split('.').pop() ?? '') : ''
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'heic', 'heif'])
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'])
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v'])
const DOWNLOADABLE_EXTS = new Set([
  'pdf',
  'doc',
  'docx',
  'odt',
  'rtf',
  'txt',
  'csv',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'zip',
  ...IMAGE_EXTS,
  ...AUDIO_EXTS,
  ...VIDEO_EXTS,
])

const urlOf = (doc: PilgrimageDocument): string | undefined => props.resolveDocUrl(doc)

/** Podgląd i druk działają tylko dla PDF. */
const isPdf = (url?: string): boolean => cleanExt(url) === 'pdf'
const isImageDoc = (doc: PilgrimageDocument): boolean => IMAGE_EXTS.has(cleanExt(doc.file || urlOf(doc)))
const isAudioDoc = (doc: PilgrimageDocument): boolean => AUDIO_EXTS.has(cleanExt(doc.file || urlOf(doc)))
const isVideoDoc = (doc: PilgrimageDocument): boolean => VIDEO_EXTS.has(cleanExt(doc.file || urlOf(doc)))
const isExternalWebLink = (doc: PilgrimageDocument): boolean =>
  Boolean(
    !doc.file &&
    doc.fileUrl &&
    /^https?:\/\//i.test(doc.fileUrl) &&
    !DOWNLOADABLE_EXTS.has(cleanExt(doc.fileUrl)),
  )

/** Ścieżka lokalna (public/) - tylko tu atrybut `download` ma sens. */
const isLocalPath = (url: string): boolean => !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)

const fileName = (doc: PilgrimageDocument): string => doc.file ?? doc.fileUrl?.split('/').pop() ?? doc.name

const openPreview = (doc: PilgrimageDocument): void => {
  if (isPdf(urlOf(doc))) previewDoc.value = doc
}

const closePreview = (): void => {
  previewDoc.value = null
}
</script>

<template>
  <div>
    <ListSkeleton v-if="loading && !documents.length" :rows="3" />

    <EmptyState v-else-if="!documents.length" icon="mdi-file-document-outline" :title="emptyTitle" />

    <template v-else>
      <QList bordered separator class="q-mb-md">
        <QItem v-for="doc in documents" :key="doc.id">
          <QItemSection>
            <QItemLabel>{{ doc.name }}</QItemLabel>
            <QItemLabel v-if="doc.description" caption>{{ doc.description }}</QItemLabel>

            <div v-if="urlOf(doc) && isImageDoc(doc)" class="q-mt-sm">
              <img
                :src="urlOf(doc)"
                :alt="doc.name"
                class="utd-doc-image-thumb"
                data-testid="document-image-thumb"
              />
            </div>
            <div v-else-if="urlOf(doc) && isAudioDoc(doc)" class="q-mt-sm">
              <audio
                :src="urlOf(doc)"
                controls
                preload="metadata"
                class="utd-doc-audio"
                data-testid="document-audio-player"
              />
            </div>
            <div v-else-if="urlOf(doc) && isVideoDoc(doc)" class="q-mt-sm">
              <video
                :src="urlOf(doc)"
                controls
                playsinline
                preload="metadata"
                class="utd-doc-video"
                data-testid="document-video-player"
              />
            </div>

            <div
              v-if="urlOf(doc)"
              class="row items-center q-gutter-xs q-mt-sm"
              data-testid="document-actions"
            >
              <QBtn
                v-if="isPdf(urlOf(doc))"
                outline
                color="primary"
                no-caps
                icon="mdi-file-pdf-box"
                :label="t('documents.preview', 'Podgląd')"
                style="min-height: 44px"
                data-testid="document-preview"
                :aria-label="`${t('documents.preview', 'Podgląd')}: ${doc.name}`"
                @click="openPreview(doc)"
              />
              <QBtn
                v-if="isPdf(urlOf(doc))"
                outline
                color="primary"
                no-caps
                icon="mdi-printer-outline"
                :label="t('documents.print', 'Drukuj')"
                style="min-height: 44px"
                :aria-label="`${t('documents.print', 'Drukuj')}: ${doc.name}`"
                :href="urlOf(doc)"
                target="_blank"
                rel="noopener noreferrer"
              />
              <a
                v-if="isExternalWebLink(doc)"
                class="utd-doc-download"
                :href="urlOf(doc)"
                target="_blank"
                rel="noopener noreferrer"
                data-testid="document-open-link"
                :aria-label="`Otwórz link: ${doc.name}`"
              >
                <QIcon name="mdi-open-in-new" size="20px" />
                <span>Otwórz link</span>
              </a>
              <a
                v-else
                class="utd-doc-download"
                :href="urlOf(doc)"
                :download="urlOf(doc) && isLocalPath(urlOf(doc) as string) ? fileName(doc) : undefined"
                :aria-label="`${t('documents.download', 'Pobierz')}: ${doc.name}`"
              >
                <QIcon name="mdi-download" size="20px" />
                <span>{{ t('documents.download', 'Pobierz') }}</span>
              </a>
            </div>
            <QItemLabel v-else caption>{{ t('documents.preparing', 'Przygotowywanie pliku') }}</QItemLabel>
          </QItemSection>
        </QItem>
      </QList>

      <QBanner v-if="pickupHint" dense class="bg-info text-white">{{ pickupHint }}</QBanner>
    </template>

    <QDialog
      :model-value="previewDoc !== null"
      transition-show="scale"
      transition-hide="scale"
      @update:model-value="closePreview"
    >
      <QCard class="utd-doc-preview">
        <QCardSection class="row items-center justify-between">
          <div class="text-subtitle1">{{ previewDoc?.name }}</div>
          <QBtn
            flat
            round
            icon="mdi-close"
            :aria-label="t('common.close', 'Zamknij')"
            style="min-width: 44px; min-height: 44px"
            @click="closePreview"
          />
        </QCardSection>

        <QCardSection class="q-pt-none">
          <iframe
            v-if="previewDoc && urlOf(previewDoc)"
            :src="urlOf(previewDoc)"
            :title="previewDoc.name"
            class="utd-doc-frame"
          />
        </QCardSection>

        <QCardActions align="right">
          <QBtn
            flat
            no-caps
            :label="t('common.close', 'Zamknij')"
            style="min-height: 44px"
            @click="closePreview"
          />
          <QBtn
            v-if="previewDoc && urlOf(previewDoc)"
            color="primary"
            no-caps
            icon="mdi-printer-outline"
            :label="t('documents.print', 'Drukuj')"
            style="min-height: 44px"
            :href="urlOf(previewDoc)"
            target="_blank"
            rel="noopener noreferrer"
          />
        </QCardActions>
      </QCard>
    </QDialog>
  </div>
</template>

<style scoped>
.utd-doc-preview {
  width: 92vw;
  max-width: 980px;
}
.utd-doc-frame {
  width: 100%;
  height: 70vh;
  border: 0;
}
.utd-doc-image-thumb {
  display: block;
  max-width: min(360px, 100%);
  max-height: 220px;
  border-radius: 12px;
  object-fit: cover;
}
.utd-doc-audio {
  display: block;
  width: min(360px, 100%);
  min-height: 44px;
}
.utd-doc-video {
  display: block;
  max-width: min(420px, 100%);
  max-height: 240px;
  border-radius: 12px;
}
.utd-doc-download {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  padding: 0 8px;
  color: inherit;
  text-decoration: none;
}
</style>
