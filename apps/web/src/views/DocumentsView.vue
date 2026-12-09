<script setup lang="ts">
/** Dokumenty - lista z API dla aktywnej pielgrzymki, podgląd PDF w oknie. */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { isCordovaApp, shareFile } from '@ordynariat/shared/cordova/files'
import type { PilgrimageDocument } from '@ordynariat/shared'
import { COLLECTIONS, apiBaseForPage } from '@ordynariat/shared'
import { buildFileUrl } from '@ordynariat/api-client'
import { notifyLater } from '@/app/notifyLater'
import { resolveRedistributableUrl } from '@/utils/publicLinks'
import { useOfflineStore } from '@/stores/offline'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { sessionClient, useSessionStore } from '@/stores/session'

const { t } = useI18n()
const router = useRouter()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()

const documents = ref<PilgrimageDocument[]>([])
const loading = ref(false)
const error = ref('')
const previewDoc = ref<PilgrimageDocument | null>(null)
/** Dane z jawnej migawki offline - pokazywane wyłącznie z oznaczeniem offline. */
const offlineFallback = ref(false)

/** Dokumenty zapisane offline - tylko tej pielgrzymki. Store może nie istnieć w lekkich testach - wtedy brak fallbacku. */
const readOfflineDocuments = (pilgrimageId: string): PilgrimageDocument[] => {
  try {
    return useOfflineStore().documentsFor(pilgrimageId)
  } catch {
    return []
  }
}

/** Numer żądania - odpowiedź starej pielgrzymki nie nadpisze nowej listy. */
let requestId = 0

const pilgrimageId = computed(() => pilgrimage.active?.id || pilgrimage.activeId)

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

/** Podgląd i druk działają tylko dla PDF (reszta to multimedia, linki albo pliki do pobrania). */
const isPdf = (url?: string): boolean => cleanExt(url) === 'pdf'

/** Ścieżka lokalna (public/) - tylko tu atrybut `download` ma sens. */
const isLocalPath = (url: string): boolean => !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)

/** Plik ze storage (ADR-0038) ma pierwszeństwo przed linkiem zewnętrznym. */
const storedUrl = (doc: PilgrimageDocument): string => {
  if (!doc.file) return ''
  const base = apiBaseForPage(import.meta.env.VITE_PB_URL ?? '', globalThis.location?.origin ?? '')
  return base
    ? buildFileUrl(base, COLLECTIONS.pilgrimageDocuments, doc.id, doc.file, sessionClient.authToken)
    : ''
}

/** Efektywny adres dokumentu: storage albo fallback `fileUrl`. */
const docUrl = (doc: PilgrimageDocument): string | undefined => storedUrl(doc) || doc.fileUrl

const isImageDoc = (doc: PilgrimageDocument): boolean => IMAGE_EXTS.has(cleanExt(doc.file || docUrl(doc)))
const isAudioDoc = (doc: PilgrimageDocument): boolean => AUDIO_EXTS.has(cleanExt(doc.file || docUrl(doc)))
const isVideoDoc = (doc: PilgrimageDocument): boolean => VIDEO_EXTS.has(cleanExt(doc.file || docUrl(doc)))
const isExternalWebLink = (doc: PilgrimageDocument): boolean =>
  Boolean(
    !doc.file &&
    doc.fileUrl &&
    /^https?:\/\//i.test(doc.fileUrl) &&
    !DOWNLOADABLE_EXTS.has(cleanExt(doc.fileUrl)),
  )

const fileName = (doc: PilgrimageDocument): string => doc.file ?? doc.fileUrl?.split('/').pop() ?? doc.name

const fetchDocuments = async (): Promise<void> => {
  // Każde wejście, także wylogowanie, unieważnia żądanie w locie: jego odpowiedź nie trafi do migawki.
  const current = ++requestId
  const id = pilgrimageId.value
  // Gość widzi bramkę logowania - żadnych żądań do API.
  if (!session.isAuthenticated || !id) {
    loading.value = false
    return
  }
  loading.value = true
  error.value = ''
  offlineFallback.value = false
  documents.value = []
  try {
    const repos = await session.loadRepos()
    // `fresh: true` - dokumenty moga byc dodane w trakcie pielgrzymki;
    // przy braku sieci repo zwraca ostatnia wersje (stale) zamiast bledu.
    const result = await repos.documents.list(id, { fresh: true })
    // Po wylogowaniu odpowiedź nie może zapisać dokumentów w migawce (ADR-0010, ADR-0072 pkt 5).
    if (current !== requestId || !session.isAuthenticated) return
    if (!result.ok) {
      // Migawka tylko przy błędzie przejściowym (sieć, timeout, 429, 500, 502, 503, 504); 403 to błąd.
      const saved = result.error.retryable ? readOfflineDocuments(id).filter((doc) => doc.isPublished) : []
      if (saved.length > 0) {
        documents.value = saved
        offlineFallback.value = true
        return
      }
      error.value = result.error.message || t('common.error')
      return
    }
    documents.value = result.data.filter((doc) => doc.isPublished)
    try {
      useOfflineStore().saveDocuments(id, documents.value)
    } catch {
      /* brak aktywnej Pinii w lekkim teście */
    }
  } finally {
    if (current === requestId) loading.value = false
  }
}

watch([pilgrimageId, () => session.isAuthenticated], () => void fetchDocuments(), { immediate: true })

const openPreview = (doc: PilgrimageDocument): void => {
  if (isPdf(docUrl(doc))) previewDoc.value = doc
}

const closePreview = (): void => {
  previewDoc.value = null
}

const cordova = isCordovaApp()
const busyDocId = ref('')

/** Publiczny adres pliku (bez `http://localhost`); `''`, gdy go nie ma. */
const externalUrl = (doc: PilgrimageDocument): string => resolveRedistributableUrl(docUrl(doc))

/** Adres akcji „Drukuj”: web — oryginał, Cordova — publiczny plik. */
const printHref = (doc: PilgrimageDocument | null): string | undefined => {
  if (!doc) return undefined
  return (cordova ? externalUrl(doc) : docUrl(doc)) || undefined
}

type CordovaWindow = Window & {
  cordova?: { InAppBrowser?: { open?: (url: string, target?: string) => unknown } }
}

/** Otwarcie w systemowej przeglądarce; `false`, gdy plugin jeszcze nie istnieje. */
const openExternally = (url: string): boolean => {
  const open = (window as CordovaWindow).cordova?.InAppBrowser?.open
  if (typeof open !== 'function') return false
  open(url, '_system')
  return true
}

/** Pobranie/udostępnienie pliku: web przez kotwicę, Cordova przez arkusz. */
const downloadDocument = async (doc: PilgrimageDocument): Promise<void> => {
  const url = docUrl(doc)
  if (!url) return

  if (!cordova) {
    const link = document.createElement('a')
    link.href = url
    if (isLocalPath(url)) link.download = fileName(doc)
    link.rel = 'noopener'
    // Kotwica musi być w DOM - inaczej część przeglądarek ignoruje click().
    document.body.appendChild(link)
    link.click()
    link.remove()
    return
  }

  if (busyDocId.value) return
  busyDocId.value = doc.id
  try {
    // WebView nie ma DownloadListenera - próbujemy systemowego arkusza.
    let result: Awaited<ReturnType<typeof shareFile>> = 'failed'
    try {
      const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(3000) : undefined
      const response = await fetch(url, { signal })
      if (response.ok) result = await shareFile(fileName(doc), await response.blob())
    } catch {
      result = 'failed'
    }
    if (result === 'shared') {
      notifyLater({ type: 'positive', message: t('documents.shared') })
      return
    }
    if (result === 'cancelled') return

    const external = externalUrl(doc)
    if (external && openExternally(external)) {
      notifyLater({ type: 'info', message: t('documents.downloadHint') })
      return
    }
    notifyLater({ type: 'warning', message: t('documents.downloadUnavailable') })
  } finally {
    busyDocId.value = ''
  }
}
</script>

<template>
  <div class="q-layout-padding">
    <q-btn
      outline
      color="primary"
      no-caps
      icon="mdi-translate"
      :label="t('documents.openTranslator')"
      :to="{ path: '/tlumacz' }"
      class="q-mb-md"
      data-testid="documents-open-translator"
    />

    <EmptyState
      v-if="!session.isAuthenticated"
      icon="mdi-account-lock-outline"
      :title="t('documents.loginRequired')"
      :action-label="t('account.loginCta')"
      @action="router.push({ name: 'logowanie' })"
    />

    <template v-else>
      <q-banner v-if="error" class="bg-warning text-white q-mb-md" role="alert">
        {{ error }}
        <template #action>
          <q-btn flat no-caps :label="t('common.retry')" @click="fetchDocuments" />
        </template>
      </q-banner>

      <q-banner
        v-if="offlineFallback"
        data-testid="documents-offline-hint"
        class="bg-info text-white q-mb-md"
        role="status"
      >
        {{ t('offline.banner') }}
      </q-banner>

      <ListSkeleton v-if="loading && !documents.length" :rows="3" />

      <EmptyState
        v-else-if="!loading && !documents.length && !error"
        icon="mdi-file-document-outline"
        :title="t('documents.empty')"
      />

      <div v-else>
        <q-list bordered separator class="q-mb-md">
          <q-item v-for="doc in documents" :key="doc.id">
            <q-item-section>
              <q-item-label>{{ doc.name }}</q-item-label>
              <q-item-label v-if="doc.description" caption>{{ doc.description }}</q-item-label>
              <div v-if="docUrl(doc) && isImageDoc(doc)" class="q-mt-sm">
                <img
                  :src="docUrl(doc)"
                  :alt="doc.name"
                  class="utd-doc-image-thumb"
                  data-testid="document-image-thumb"
                />
              </div>
              <div v-else-if="docUrl(doc) && isAudioDoc(doc)" class="q-mt-sm">
                <audio
                  :src="docUrl(doc)"
                  controls
                  preload="metadata"
                  class="utd-doc-audio"
                  data-testid="document-audio-player"
                />
              </div>
              <div v-else-if="docUrl(doc) && isVideoDoc(doc)" class="q-mt-sm">
                <video
                  :src="docUrl(doc)"
                  controls
                  playsinline
                  preload="metadata"
                  class="utd-doc-video"
                  data-testid="document-video-player"
                />
              </div>
              <div
                v-if="docUrl(doc)"
                class="row items-center q-gutter-xs q-mt-sm"
                data-testid="document-actions"
              >
                <q-btn
                  v-if="isPdf(docUrl(doc))"
                  outline
                  color="primary"
                  no-caps
                  icon="mdi-file-pdf-box"
                  :label="t('documents.preview')"
                  class="q-btn--action"
                  data-testid="document-preview"
                  :aria-label="`${t('documents.preview')}: ${doc.name}`"
                  @click="openPreview(doc)"
                />
                <q-btn
                  v-if="isPdf(docUrl(doc)) && printHref(doc)"
                  outline
                  color="primary"
                  no-caps
                  icon="mdi-printer-outline"
                  :label="t('documents.print')"
                  class="q-btn--action"
                  :aria-label="`${t('documents.print')}: ${doc.name}`"
                  :href="printHref(doc)"
                  target="_blank"
                  rel="noopener noreferrer"
                />
                <a
                  v-if="isExternalWebLink(doc)"
                  class="utd-doc-download"
                  :href="docUrl(doc)"
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="document-open-link"
                  :aria-label="`Otwórz link: ${doc.name}`"
                >
                  <q-icon name="mdi-open-in-new" size="20px" />
                  <span>Otwórz link</span>
                </a>
                <template v-else>
                  <q-btn
                    v-if="cordova"
                    flat
                    no-caps
                    icon="mdi-download"
                    :label="t('documents.download')"
                    :loading="busyDocId === doc.id"
                    :aria-label="`${t('documents.download')}: ${doc.name}`"
                    @click="downloadDocument(doc)"
                  />
                  <a
                    v-else
                    class="utd-doc-download"
                    :href="docUrl(doc)"
                    :download="docUrl(doc) && isLocalPath(docUrl(doc) as string) ? fileName(doc) : undefined"
                    :aria-label="`${t('documents.download')}: ${doc.name}`"
                  >
                    <q-icon name="mdi-download" size="20px" />
                    <span>{{ t('documents.download') }}</span>
                  </a>
                </template>
              </div>
              <q-item-label v-else caption>{{ t('documents.preparing') }}</q-item-label>
            </q-item-section>
          </q-item>
        </q-list>

        <q-banner dense class="bg-info text-white">{{ t('documents.pickup') }}</q-banner>

        <q-dialog
          :model-value="previewDoc !== null"
          transition-show="scale"
          transition-hide="scale"
          @update:model-value="closePreview"
        >
          <q-card class="utd-doc-preview">
            <q-card-section class="row items-center justify-between">
              <div class="text-subtitle1">{{ previewDoc?.name }}</div>
              <q-btn flat round icon="mdi-close" :aria-label="t('common.close')" @click="closePreview" />
            </q-card-section>

            <q-card-section class="q-pt-none">
              <iframe
                v-if="!cordova && previewDoc && docUrl(previewDoc)"
                :src="docUrl(previewDoc)"
                :title="previewDoc.name"
                class="utd-doc-frame"
              />
              <div v-else-if="cordova" data-testid="document-cordova-preview">
                <p class="text-body2 text-grey-7 q-mb-md">{{ t('documents.cordovaPreview') }}</p>
                <q-btn
                  v-if="previewDoc && externalUrl(previewDoc)"
                  color="primary"
                  no-caps
                  icon="mdi-file-pdf-box"
                  :label="t('documents.openPdf')"
                  :href="externalUrl(previewDoc)"
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="document-open-pdf"
                />
                <q-banner v-else data-testid="document-unavailable" dense class="bg-warning text-white">
                  {{ t('documents.unavailableInApp') }}
                </q-banner>
              </div>
            </q-card-section>

            <q-card-actions align="right">
              <q-btn flat no-caps :label="t('common.close')" @click="closePreview" />
              <q-btn
                flat
                no-caps
                icon="mdi-download"
                :label="t('documents.download')"
                :loading="previewDoc !== null && busyDocId === previewDoc.id"
                @click="previewDoc && downloadDocument(previewDoc)"
              />
              <q-btn
                v-if="printHref(previewDoc)"
                color="primary"
                no-caps
                icon="mdi-printer-outline"
                :label="t('documents.print')"
                :aria-label="`${t('documents.print')}: ${previewDoc?.name ?? ''}`"
                :href="printHref(previewDoc)"
                target="_blank"
                rel="noopener noreferrer"
              />
            </q-card-actions>
          </q-card>
        </q-dialog>
      </div>
    </template>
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
