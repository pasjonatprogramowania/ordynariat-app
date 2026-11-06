<script setup lang="ts">
/** Dokumenty - lista z API dla aktywnej pielgrzymki, podgląd PDF w oknie. */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import type { PilgrimageDocument } from '@ordynariat/shared'
import { useOfflineStore } from '@/stores/offline'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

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

/** Store offline może nie istnieć w lekkich harnessach testowych - wtedy brak fallbacku. */
const readOfflineDocuments = (): PilgrimageDocument[] => {
  try {
    return useOfflineStore().documents
  } catch {
    return []
  }
}

/** Numer żądania - odpowiedź starej pielgrzymki nie nadpisze nowej listy. */
let requestId = 0

const pilgrimageId = computed(() => pilgrimage.active?.id ?? '')

/** Podgląd i druk działają tylko dla PDF (reszta to linki do pobrania). */
const isPdf = (url?: string): boolean => {
  if (!url) return false
  const clean = url.split(/[?#]/)[0]?.toLowerCase() ?? ''
  return clean.endsWith('.pdf')
}

/** Ścieżka lokalna (public/) - tylko tu atrybut `download` ma sens. */
const isLocalPath = (url: string): boolean => !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)

const fileName = (doc: PilgrimageDocument): string => doc.fileUrl?.split('/').pop() || doc.name

const fetchDocuments = async (): Promise<void> => {
  // Gość widzi bramkę logowania - żadnych żądań do API.
  if (!session.isAuthenticated) return
  const id = pilgrimageId.value
  if (!id) return
  const current = ++requestId
  loading.value = true
  error.value = ''
  offlineFallback.value = false
  documents.value = []
  try {
    const repos = await session.loadRepos()
    const result = await repos.documents.list(id)
    if (current !== requestId) return
    if (!result.ok) {
      const saved = readOfflineDocuments().filter((doc) => doc.isPublished)
      if (saved.length > 0) {
        documents.value = saved
        offlineFallback.value = true
        return
      }
      error.value = result.error.message || t('common.error')
      return
    }
    documents.value = result.data.filter((doc) => doc.isPublished)
  } finally {
    if (current === requestId) loading.value = false
  }
}

watch([pilgrimageId, () => session.isAuthenticated], () => void fetchDocuments(), { immediate: true })

const openPreview = (doc: PilgrimageDocument): void => {
  if (isPdf(doc.fileUrl)) previewDoc.value = doc
}

const closePreview = (): void => {
  previewDoc.value = null
}

/** Pobranie pliku z dialogu podglądu (na liście jest zwykła kotwica). */
const downloadDocument = (doc: PilgrimageDocument): void => {
  if (!doc.fileUrl) return
  const link = document.createElement('a')
  link.href = doc.fileUrl
  if (isLocalPath(doc.fileUrl)) link.download = fileName(doc)
  link.rel = 'noopener'
  // Kotwica musi być w DOM - inaczej część przeglądarek ignoruje click().
  document.body.appendChild(link)
  link.click()
  link.remove()
}
</script>

<template>
  <div class="q-layout-padding">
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
              <div
                v-if="doc.fileUrl"
                class="row items-center q-gutter-xs q-mt-sm"
                data-testid="document-actions"
              >
                <q-btn
                  v-if="isPdf(doc.fileUrl)"
                  outline
                  color="primary"
                  no-caps
                  icon="mdi-file-pdf-box"
                  :label="t('documents.preview')"
                  class="q-btn--action"
                  :aria-label="`${t('documents.preview')}: ${doc.name}`"
                  @click="openPreview(doc)"
                />
                <q-btn
                  v-if="isPdf(doc.fileUrl)"
                  outline
                  color="primary"
                  no-caps
                  icon="mdi-printer-outline"
                  :label="t('documents.print')"
                  class="q-btn--action"
                  :aria-label="`${t('documents.print')}: ${doc.name}`"
                  :href="doc.fileUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                />
                <a
                  class="utd-doc-download"
                  :href="doc.fileUrl"
                  :download="isLocalPath(doc.fileUrl) ? fileName(doc) : undefined"
                  :aria-label="`${t('documents.download')}: ${doc.name}`"
                >
                  <q-icon name="mdi-download" size="20px" />
                  <span>{{ t('documents.download') }}</span>
                </a>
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
                v-if="previewDoc?.fileUrl"
                :src="previewDoc.fileUrl"
                :title="previewDoc.name"
                class="utd-doc-frame"
              />
            </q-card-section>

            <q-card-actions align="right">
              <q-btn flat no-caps :label="t('common.close')" @click="closePreview" />
              <q-btn
                flat
                no-caps
                icon="mdi-download"
                :label="t('documents.download')"
                @click="previewDoc && downloadDocument(previewDoc)"
              />
              <q-btn
                color="primary"
                no-caps
                icon="mdi-printer-outline"
                :label="t('documents.print')"
                :href="previewDoc?.fileUrl ?? undefined"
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
