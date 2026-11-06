<script setup lang="ts">
/** Strona wydruku dokumentu - dokument z API, osadza PDF i otwiera okno drukowania. */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { isCordovaApp } from '@ordynariat/shared/cordova/files'
import type { PilgrimageDocument } from '@ordynariat/shared'
import { resolveRedistributableUrl } from '@/utils/publicLinks'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const route = useRoute()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()

const doc = ref<PilgrimageDocument | null>(null)
const cordova = isCordovaApp()

const docId = computed(() => String(route.params.id ?? ''))
/** Publiczny adres PDF-a; `''`, gdy plik jest tylko lokalny. */
const externalUrl = computed(() => resolveRedistributableUrl(doc.value?.fileUrl))

const fetchDoc = async (): Promise<void> => {
  doc.value = null
  const pilgrimageId = pilgrimage.active?.id ?? ''
  if (!pilgrimageId || !docId.value) return
  const repos = await session.loadRepos()
  const result = await repos.documents.list(pilgrimageId)
  if (!result.ok) return
  doc.value = result.data.find((entry) => entry.id === docId.value) ?? null
}

watch(
  () => pilgrimage.active?.id,
  () => void fetchDoc(),
  { immediate: true },
)
</script>

<template>
  <div class="q-layout-padding">
    <div class="row items-center q-gutter-sm q-mb-md utd-print-toolbar">
      <q-btn flat no-caps icon="mdi-arrow-left" :label="t('common.back')" :to="{ name: 'dokumenty' }" />
      <q-btn
        v-if="!cordova || externalUrl"
        color="primary"
        no-caps
        icon="mdi-printer-outline"
        :label="t('documents.print')"
        :href="cordova ? externalUrl : (doc?.fileUrl ?? undefined)"
        target="_blank"
        rel="noopener noreferrer"
      />
      <span class="text-caption text-grey-7">{{ t('documents.printHint') }}</span>
    </div>

    <template v-if="cordova && doc">
      <q-banner dense class="bg-info text-white q-mb-md">{{ t('documents.cordovaPreview') }}</q-banner>
      <q-btn
        v-if="externalUrl"
        color="primary"
        no-caps
        icon="mdi-file-pdf-box"
        :label="t('documents.openPdf')"
        :href="externalUrl"
        target="_blank"
        rel="noopener noreferrer"
      />
      <q-banner v-else dense class="bg-warning text-white">
        {{ t('documents.unavailableInApp') }}
      </q-banner>
    </template>
    <iframe v-else-if="doc?.fileUrl" :src="doc.fileUrl" :title="doc.name" class="utd-print-frame" />
    <EmptyState v-else :title="t('documents.preparing')" />
  </div>
</template>

<style scoped>
.utd-print-frame {
  width: 100%;
  height: calc(100dvh - 150px);
  border: 0;
}

@media print {
  :global(.q-header),
  :global(.q-footer),
  :global(.q-drawer),
  :global(.q-banner),
  :global([data-testid='network-status-bar']) {
    display: none !important;
  }

  :global(.q-layout),
  :global(.q-page-container) {
    height: auto !important;
    overflow: visible !important;
  }

  :global(.q-page) {
    min-height: 0 !important;
    padding: 0 !important;
  }

  .utd-print-toolbar {
    display: none !important;
  }

  .utd-print-frame {
    height: 100vh;
    border: 0;
  }
}
</style>
