<script setup lang="ts">
/** Aktualności pielgrzymki - opublikowane ogłoszenia organizatorów z API. */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import type { NewsItem } from '@ordynariat/shared'
import { COLLECTIONS } from '@ordynariat/shared'
import { buildFileUrl } from '@ordynariat/api-client'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()

const items = ref<NewsItem[]>([])
const loading = ref(false)
const error = ref('')
const lightboxOpen = ref(false)
const lightboxUrl = ref('')

/** Numer żądania - odpowiedź starej pielgrzymki nie nadpisze nowej listy. */
let requestId = 0

const pilgrimageId = computed(() => pilgrimage.active?.id ?? '')

const dateLabel = (item: NewsItem): string => {
  const value = item.publishedAt || item.createdAt
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' })
}

const openImage = (url?: string): void => {
  if (!url) return
  lightboxUrl.value = url
  lightboxOpen.value = true
}

/** Plik ze storage (ADR-0038) ma pierwszeństwo przed linkiem zewnętrznym. */
const storedUrl = (item: NewsItem, field: 'image' | 'file'): string => {
  const filename = field === 'image' ? item.image : item.file
  if (!filename) return ''
  const base = (import.meta.env.VITE_PB_URL as string | undefined) ?? ''
  return base ? buildFileUrl(base, COLLECTIONS.news, item.id, filename) : ''
}

/** Efektywny adres zdjęcia / pliku: storage albo fallback URL. */
const imageSrc = (item: NewsItem): string | undefined => storedUrl(item, 'image') || item.imageUrl
const fileHref = (item: NewsItem): string | undefined => storedUrl(item, 'file') || item.fileUrl

const fetchNews = async (): Promise<void> => {
  const id = pilgrimageId.value
  if (!id) return
  const current = ++requestId
  loading.value = true
  error.value = ''
  items.value = []
  try {
    const repos = await session.loadRepos()
    const result = await repos.news.list(id, { sort: '-published_at' })
    if (current !== requestId) return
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

    <div v-else class="news-list">
      <q-card v-for="item in items" :key="item.id" flat bordered class="q-pa-md q-mb-md">
        <div class="row items-baseline justify-between q-gutter-x-sm">
          <h2 class="text-subtitle1 text-weight-bold q-my-none">{{ item.title }}</h2>
          <span v-if="dateLabel(item)" class="text-caption text-grey-7">
            {{ t('news.publishedAt') }}: {{ dateLabel(item) }}
          </span>
        </div>

        <p v-if="item.excerpt" class="text-body2 q-mt-sm news-text">{{ item.excerpt }}</p>
        <p class="text-body2 q-mt-sm news-text">{{ item.body }}</p>

        <button
          v-if="imageSrc(item)"
          type="button"
          class="news-image-button q-mt-md"
          :aria-label="`Powiększ zdjęcie: ${item.title}`"
          @click="openImage(imageSrc(item))"
        >
          <q-img :src="imageSrc(item)" :alt="item.title" height="240px" fit="cover" class="news-image" />
        </button>

        <div v-if="item.authorName" class="row items-center q-gutter-x-sm q-mt-md text-body2">
          <q-icon name="mdi-account-outline" size="20px" />
          <span>
            {{ t('news.author') }}:
            <strong>{{ item.authorName }}</strong>
            <template v-if="item.authorRole"> — {{ item.authorRole }}</template>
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

        <a
          v-if="fileHref(item)"
          class="news-resource q-mt-sm"
          :href="fileHref(item)"
          target="_blank"
          rel="noopener noreferrer"
          download
        >
          <q-icon name="mdi-download" size="20px" />
          <span>{{ t('news.file') }}</span>
        </a>
      </q-card>
    </div>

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
        <q-img :src="lightboxUrl" fit="contain" class="news-lightbox__image" />
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.news-text {
  white-space: pre-wrap;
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
  color: #fff;
}

body.body--dark .news-resource {
  border-color: rgba(255, 255, 255, 0.18);
}

body.body--dark .news-resource:hover {
  background: rgba(255, 255, 255, 0.08);
}
</style>
