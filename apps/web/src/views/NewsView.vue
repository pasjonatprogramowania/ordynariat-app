<script setup lang="ts">
/** Aktualności pielgrzymki - opublikowane ogłoszenia organizatorów z API. */
import { motion } from 'motion-v'
import { listItemVariants, listVariants, motionPress } from '@ordynariat/ui/motion'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import type { NewsItem } from '@ordynariat/shared'
import { COLLECTIONS, apiBaseForPage, parseTimestamp } from '@ordynariat/shared'
import { isCordovaApp, shareFile } from '@ordynariat/shared/cordova/files'
import { buildFileUrl, fetchFileBlob } from '@ordynariat/api-client'
import { notifyLater } from '@/app/notifyLater'
import { resolveRedistributableUrl } from '@/utils/publicLinks'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { sessionClient, useSessionStore } from '@/stores/session'

const { t } = useI18n()
/** Link z czatu (`?news=<id>`) podświetla konkretną aktualność. */
const highlightId = computed(() =>
  typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('news') || '',
)
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()

const items = ref<NewsItem[]>([])
const fileToken = ref('')
const loading = ref(false)
const error = ref('')
const lightboxOpen = ref(false)
const lightboxUrl = ref('')
const cordova = isCordovaApp()
const busyNewsId = ref('')

/** Numer żądania - odpowiedź starej pielgrzymki nie nadpisze nowej listy. */
let requestId = 0

const pilgrimageId = computed(() => pilgrimage.active?.id || pilgrimage.activeId)

const dateLabel = (item: NewsItem): string => {
  const date = parseTimestamp(item.publishedAt || item.createdAt)
  return date ? date.toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' }) : ''
}

const visibleAuthorName = (item: NewsItem): string => {
  const raw = item.authorName?.trim()
  if (!raw) return ''
  return raw.includes('@') ? item.authorRole?.trim() || t('news.defaultAuthor') : raw
}

const openImage = (url?: string): void => {
  if (!url) return
  lightboxUrl.value = url
  lightboxOpen.value = true
}

/**
 * Szczegóły aktualności w popupie - pełna treść, zdjęcie i załączniki.
 * Karta na liście zostaje skrócona (tytuł + skrót), a reszta w oknie.
 */
const detailItem = ref<NewsItem | null>(null)
const detailOpen = ref(false)

const openDetail = (item: NewsItem): void => {
  detailItem.value = item
  detailOpen.value = true
}

/** Plik ze storage (ADR-0038) ma pierwszeństwo przed linkiem zewnętrznym. */
const storedUrl = (item: NewsItem, field: 'image' | 'file'): string => {
  const filename = field === 'image' ? item.image : item.file
  if (!filename) return ''
  const base = apiBaseForPage(import.meta.env.VITE_PB_URL ?? '', globalThis.location?.origin ?? '')
  return base ? buildFileUrl(base, COLLECTIONS.news, item.id, filename, fileToken.value) : ''
}

/** Efektywny adres zdjęcia / pliku: storage albo fallback URL. */
const imageSrc = (item: NewsItem): string | undefined => storedUrl(item, 'image') || item.imageUrl
const fileHref = (item: NewsItem): string | undefined => storedUrl(item, 'file') || item.fileUrl
const attachmentName = (item: NewsItem): string =>
  item.file ?? item.fileUrl?.split('/').pop()?.split(/[?#]/)[0] ?? item.title

type CordovaWindow = Window & {
  cordova?: { InAppBrowser?: { open?: (url: string, target?: string) => unknown } }
}

const downloadAttachment = async (item: NewsItem): Promise<void> => {
  const url = fileHref(item)
  if (!url || !cordova || busyNewsId.value) return
  busyNewsId.value = item.id
  try {
    const blob = await fetchFileBlob(url)
    const result = blob ? await shareFile(attachmentName(item), blob) : 'failed'
    if (result === 'shared') {
      notifyLater({ type: 'positive', message: t('documents.shared') })
      return
    }
    if (result === 'cancelled') return

    const external = resolveRedistributableUrl(url)
    const open = (window as CordovaWindow).cordova?.InAppBrowser?.open
    if (external && typeof open === 'function') {
      open(external, '_system')
      notifyLater({ type: 'info', message: t('documents.downloadHint') })
      return
    }
    notifyLater({ type: 'warning', message: t('documents.downloadUnavailable') })
  } finally {
    busyNewsId.value = ''
  }
}

const fetchNews = async (): Promise<void> => {
  const id = pilgrimageId.value
  if (!id) return
  const current = ++requestId
  loading.value = true
  error.value = ''
  items.value = []
  try {
    const repos = await session.loadRepos()
    const tokenPromise =
      typeof sessionClient.ensureFileToken === 'function'
        ? sessionClient.ensureFileToken().catch(() => '')
        : Promise.resolve('')
    // `fresh: true` - aktualnosci zmieniaja sie w trakcie pielgrzymki
    // (zmiana zbiórki, odwolanie). Bez tego pielgrzym widzi wersje sprzed
    // 10 minut, bo lista jest z cache; przy braku sieci repo zwraca wersje
    // ostatnia (stale) zamiast bledu.
    const [result, nextFileToken] = await Promise.all([
      repos.news.list(id, { sort: '-published_at', fresh: true }),
      tokenPromise,
    ])
    if (current !== requestId) return
    fileToken.value = nextFileToken
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    items.value = result.data.filter((item) => item.isPublished)
  } finally {
    if (current === requestId) loading.value = false
  }
}

watch(pilgrimageId, () => void fetchNews(), { immediate: true })
</script>

<template>
  <div class="q-layout-padding">
    <q-banner v-if="error" class="bg-warning text-white q-mb-md" role="alert">
      {{ error }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="fetchNews" />
      </template>
    </q-banner>

    <ListSkeleton v-if="loading && !items.length" :rows="3" />

    <EmptyState
      v-else-if="!loading && !items.length && !error"
      icon="mdi-bullhorn-outline"
      :title="t('news.empty')"
    />

    <motion.div v-else class="news-list" :variants="listVariants" initial="hidden" animate="visible">
      <motion.div
        v-for="item in items"
        :key="item.id"
        :variants="listItemVariants"
        :while-press="motionPress"
      >
        <q-card
          flat
          bordered
          class="q-pa-md q-mb-md"
          :class="{ 'news-card--highlight': item.id === highlightId }"
          :data-news-id="item.id"
        >
          <div class="row items-baseline justify-between q-gutter-x-sm">
            <h2 class="text-subtitle1 text-weight-bold q-my-none">{{ item.title }}</h2>
            <span v-if="dateLabel(item)" class="text-caption text-grey-7">
              {{ t('news.publishedAt') }}: {{ dateLabel(item) }}
            </span>
          </div>

          <p v-if="item.excerpt" class="text-body2 q-mt-sm news-text">{{ item.excerpt }}</p>
          <p class="text-body2 q-mt-sm news-text ellipsis-3">{{ item.body }}</p>

          <button
            v-if="imageSrc(item)"
            type="button"
            class="news-image-button q-mt-md"
            :aria-label="`Powiększ zdjęcie: ${item.title}`"
            @click="openImage(imageSrc(item))"
          >
            <q-img
              :src="imageSrc(item)"
              :alt="item.title"
              height="240px"
              fit="cover"
              loading="lazy"
              decoding="async"
              class="news-image"
            />
          </button>

          <div v-if="visibleAuthorName(item)" class="row items-center q-gutter-x-sm q-mt-md text-body2">
            <q-icon name="mdi-account-outline" size="20px" />
            <span>
              {{ t('news.author') }}:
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
            <q-icon name="mdi-link-variant" size="20px" />
            <span class="ellipsis">{{ item.linkTitle || t('news.link') }}</span>
            <q-icon name="mdi-open-in-new" size="18px" />
          </a>

          <template v-if="fileHref(item)">
            <q-btn
              v-if="cordova"
              flat
              no-caps
              color="primary"
              icon="mdi-download"
              class="news-resource q-mt-sm q-px-none"
              data-testid="news-download-file"
              :label="t('news.file')"
              :loading="busyNewsId === item.id"
              @click="downloadAttachment(item)"
            />
            <a
              v-else
              class="news-resource q-mt-sm"
              :href="fileHref(item)"
              target="_blank"
              rel="noopener noreferrer"
              download
            >
              <q-icon name="mdi-download" size="20px" />
              <span>{{ t('news.file') }}</span>
            </a>
          </template>

          <div class="row justify-end">
            <q-btn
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
        </q-card>
      </motion.div>
    </motion.div>

    <q-dialog v-model="lightboxOpen">
      <q-card class="news-lightbox">
        <q-btn
          class="news-lightbox__close"
          round
          flat
          icon="mdi-close"
          :aria-label="t('common.close')"
          @click="lightboxOpen = false"
        />
        <q-img
          :src="lightboxUrl"
          fit="contain"
          loading="lazy"
          decoding="async"
          class="news-lightbox__image"
        />
      </q-card>
    </q-dialog>

    <q-dialog v-model="detailOpen" data-testid="news-detail-dialog">
      <q-card v-if="detailItem" style="width: min(94vw, 640px); max-height: 90vh">
        <q-card-section class="row items-start justify-between q-gutter-x-sm">
          <div>
            <div class="text-h6">{{ detailItem.title }}</div>
            <div v-if="dateLabel(detailItem)" class="text-caption text-grey-7">
              {{ t('news.publishedAt') }}: {{ dateLabel(detailItem) }}
            </div>
          </div>
          <q-btn
            flat
            round
            icon="mdi-close"
            :aria-label="t('common.close')"
            style="min-width: 44px; min-height: 44px"
            @click="detailOpen = false"
          />
        </q-card-section>
        <q-separator />
        <q-card-section style="overflow: auto">
          <q-img
            v-if="imageSrc(detailItem)"
            :src="imageSrc(detailItem)"
            :alt="detailItem.title"
            fit="contain"
            loading="lazy"
            decoding="async"
            class="q-mb-md"
            style="max-height: 320px"
          />
          <p v-if="detailItem.excerpt" class="text-body2 q-mt-none news-text">
            {{ detailItem.excerpt }}
          </p>
          <p class="text-body2 news-text">{{ detailItem.body }}</p>
          <div v-if="visibleAuthorName(detailItem)" class="text-caption text-grey-7 q-mt-md">
            {{ t('news.author') }}: <strong>{{ visibleAuthorName(detailItem) }}</strong>
          </div>
          <a
            v-if="fileHref(detailItem)"
            class="news-resource q-mt-sm"
            :href="fileHref(detailItem)"
            target="_blank"
            rel="noopener noreferrer"
            download
          >
            <q-icon name="mdi-download" size="20px" />
            <span>{{ attachmentName(detailItem) }}</span>
          </a>
          <a
            v-if="detailItem.linkUrl"
            class="news-resource q-mt-sm"
            :href="detailItem.linkUrl"
            target="_blank"
            rel="noopener noreferrer"
          >
            <q-icon name="mdi-link-variant" size="20px" />
            <span class="ellipsis">{{ detailItem.linkTitle || t('news.link') }}</span>
          </a>
        </q-card-section>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.news-card--highlight {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
}

.news-text {
  white-space: pre-wrap;
}

/* Skrot tresci na liscie - pelna wersja w popupie "Zobacz w calosci". */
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
  border: 1px solid rgba(0, 0, 0, 0.12);
  border-radius: 12px;
  color: inherit;
  text-decoration: none;
}

.news-resource:hover {
  background: rgba(0, 0, 0, 0.05);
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
  color: white;
}

body.body--dark .news-resource {
  border-color: rgba(255, 255, 255, 0.18);
}

body.body--dark .news-resource:hover {
  background: rgba(255, 255, 255, 0.08);
}
</style>
