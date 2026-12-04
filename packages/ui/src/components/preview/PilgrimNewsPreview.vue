<script setup lang="ts">
/** Podgląd aktualności pielgrzymki w panelu organizatora - tylko odczyt. */
import type { NewsItem } from '@ordynariat/shared'
import { parseTimestamp } from '@ordynariat/shared'
import { QBtn, QCard, QCardSection, QDialog, QIcon, QImg, QSeparator } from 'quasar'
import { ref } from 'vue'
import EmptyState from '../EmptyState.vue'
import ListSkeleton from '../ListSkeleton.vue'
import { useChatText } from '../chat/useChatText.js'

const props = withDefaults(
  defineProps<{
    items: NewsItem[]
    resolveImageSrc: (item: NewsItem) => string | undefined
    resolveFileHref: (item: NewsItem) => string | undefined
    loading?: boolean
    emptyTitle: string
  }>(),
  { loading: false },
)

const { t } = useChatText()

const lightboxOpen = ref(false)
const lightboxUrl = ref('')
const detailOpen = ref(false)
const detailItem = ref<NewsItem | null>(null)

const dateLabel = (item: NewsItem): string => {
  const date = parseTimestamp(item.publishedAt || item.createdAt)
  return date ? date.toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' }) : ''
}

const visibleAuthorName = (item: NewsItem): string => {
  const raw = item.authorName?.trim()
  if (!raw) return ''
  return raw.includes('@') ? item.authorRole?.trim() || t('news.defaultAuthor', 'Organizator') : raw
}

const attachmentName = (item: NewsItem): string =>
  item.file ?? item.fileUrl?.split('/').pop()?.split(/[?#]/)[0] ?? item.title

const openImage = (url?: string): void => {
  if (!url) return
  lightboxUrl.value = url
  lightboxOpen.value = true
}

const openDetail = (item: NewsItem): void => {
  detailItem.value = item
  detailOpen.value = true
}

const imageSrcOf = (item: NewsItem): string | undefined => props.resolveImageSrc(item)
const fileHrefOf = (item: NewsItem): string | undefined => props.resolveFileHref(item)
</script>

<template>
  <div>
    <ListSkeleton v-if="loading && !items.length" :rows="3" />

    <EmptyState v-else-if="!items.length" icon="mdi-bullhorn-outline" :title="emptyTitle" />

    <div v-else class="news-list">
      <QCard
        v-for="item in items"
        :key="item.id"
        flat
        bordered
        class="q-pa-md q-mb-md"
        :data-news-id="item.id"
      >
        <div class="row items-baseline justify-between q-gutter-x-sm">
          <h2 class="text-subtitle1 text-weight-bold q-my-none">{{ item.title }}</h2>
          <span v-if="dateLabel(item)" class="text-caption text-grey-7">
            {{ t('news.publishedAt', 'Opublikowano') }}: {{ dateLabel(item) }}
          </span>
        </div>

        <p v-if="item.excerpt" class="text-body2 q-mt-sm news-text">{{ item.excerpt }}</p>
        <p class="text-body2 q-mt-sm news-text ellipsis-3">{{ item.body }}</p>

        <button
          v-if="imageSrcOf(item)"
          type="button"
          class="news-image-button q-mt-md"
          :aria-label="`Powiększ zdjęcie: ${item.title}`"
          @click="openImage(imageSrcOf(item))"
        >
          <QImg :src="imageSrcOf(item)" :alt="item.title" height="240px" fit="cover" class="news-image" />
        </button>

        <div v-if="visibleAuthorName(item)" class="row items-center q-gutter-x-sm q-mt-md text-body2">
          <QIcon name="mdi-account-outline" size="20px" />
          <span>
            {{ t('news.author', 'Autor') }}:
            <strong>{{ visibleAuthorName(item) }}</strong>
            <template v-if="item.authorRole && visibleAuthorName(item) !== item.authorRole">
              — {{ item.authorRole }}
            </template>
          </span>
          <a
            v-if="item.authorPhone"
            class="news-contact text-accent"
            :href="`tel:${item.authorPhone.replace(/\s/g, '')}`"
          >
            {{ item.authorPhone }}
          </a>
        </div>

        <a
          v-if="item.linkUrl"
          class="news-resource q-mt-md"
          :href="item.linkUrl"
          target="_blank"
          rel="noopener noreferrer"
        >
          <QIcon name="mdi-link-variant" size="20px" />
          <span class="ellipsis">{{ item.linkTitle || t('news.link', 'Link') }}</span>
          <QIcon name="mdi-open-in-new" size="18px" />
        </a>

        <a
          v-if="fileHrefOf(item)"
          class="news-resource q-mt-sm"
          :href="fileHrefOf(item)"
          target="_blank"
          rel="noopener noreferrer"
          download
        >
          <QIcon name="mdi-download" size="20px" />
          <span>{{ t('news.file', 'Załącznik') }}</span>
        </a>

        <div class="row justify-end">
          <QBtn
            flat
            round
            color="primary"
            icon="mdi-eye-outline"
            style="min-width: 44px; min-height: 44px"
            data-testid="news-open-detail"
            :aria-label="t('news.openDetail', 'Zobacz w całości')"
            @click="openDetail(item)"
          />
        </div>
      </QCard>
    </div>

    <QDialog v-model="lightboxOpen">
      <QCard class="news-lightbox">
        <QBtn
          class="news-lightbox__close"
          round
          flat
          icon="mdi-close"
          :aria-label="t('common.close', 'Zamknij')"
          @click="lightboxOpen = false"
        />
        <QImg :src="lightboxUrl" fit="contain" class="news-lightbox__image" />
      </QCard>
    </QDialog>

    <QDialog v-model="detailOpen" data-testid="news-detail-dialog">
      <QCard v-if="detailItem" style="width: min(94vw, 640px); max-height: 90vh">
        <QCardSection class="row items-start justify-between q-gutter-x-sm">
          <div>
            <div class="text-h6">{{ detailItem.title }}</div>
            <div v-if="dateLabel(detailItem)" class="text-caption text-grey-7">
              {{ t('news.publishedAt', 'Opublikowano') }}: {{ dateLabel(detailItem) }}
            </div>
          </div>
          <QBtn
            flat
            round
            icon="mdi-close"
            :aria-label="t('common.close', 'Zamknij')"
            style="min-width: 44px; min-height: 44px"
            @click="detailOpen = false"
          />
        </QCardSection>
        <QSeparator />
        <QCardSection style="overflow: auto">
          <QImg
            v-if="imageSrcOf(detailItem)"
            :src="imageSrcOf(detailItem)"
            :alt="detailItem.title"
            fit="contain"
            class="q-mb-md"
            style="max-height: 320px"
          />
          <p v-if="detailItem.excerpt" class="text-body2 q-mt-none news-text">
            {{ detailItem.excerpt }}
          </p>
          <p class="text-body2 news-text">{{ detailItem.body }}</p>
          <div v-if="visibleAuthorName(detailItem)" class="text-caption text-grey-7 q-mt-md">
            {{ t('news.author', 'Autor') }}: <strong>{{ visibleAuthorName(detailItem) }}</strong>
          </div>
          <a
            v-if="fileHrefOf(detailItem)"
            class="news-resource q-mt-sm"
            :href="fileHrefOf(detailItem)"
            target="_blank"
            rel="noopener noreferrer"
            download
          >
            <QIcon name="mdi-download" size="20px" />
            <span>{{ attachmentName(detailItem) }}</span>
          </a>
          <a
            v-if="detailItem.linkUrl"
            class="news-resource q-mt-sm"
            :href="detailItem.linkUrl"
            target="_blank"
            rel="noopener noreferrer"
          >
            <QIcon name="mdi-link-variant" size="20px" />
            <span class="ellipsis">{{ detailItem.linkTitle || t('news.link', 'Link') }}</span>
          </a>
        </QCardSection>
      </QCard>
    </QDialog>
  </div>
</template>

<style scoped>
.news-text {
  white-space: pre-wrap;
}

.ellipsis-3 {
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.news-image-button {
  display: block;
  width: 100%;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  border-radius: 12px;
  overflow: hidden;
  cursor: zoom-in;
}

.news-image-button:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
}

.news-image {
  border-radius: 12px;
  overflow: hidden;
}

.news-contact {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  text-decoration: none;
}

.news-resource {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 10px 12px;
  border: 1px solid var(--q-border);
  border-radius: 12px;
  color: inherit;
  text-decoration: none;
}

.news-resource:hover {
  background: var(--q-hover);
}

.news-resource:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
}

.news-lightbox {
  position: relative;
  background: transparent;
  box-shadow: none;
  max-width: 90vw;
  max-height: 80vh;
}

.news-lightbox__image {
  width: 90vw;
  height: 80vh;
}

.news-lightbox__close {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 1;
  background: rgba(0, 0, 0, 0.55);
  color: var(--q-chat-bubble-out-text);
}
</style>
