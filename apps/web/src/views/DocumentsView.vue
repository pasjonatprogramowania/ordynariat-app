<script setup lang="ts">
/** Dokumenty - podgląd PDF w oknie i strona do drukowania. */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { documents, type DocumentEntry } from '@/data/documents'

const { t } = useI18n()
const router = useRouter()
const previewDoc = ref<DocumentEntry | null>(null)

const openPreview = (doc: DocumentEntry): void => {
  if (doc.file) previewDoc.value = doc
}

const closePreview = (): void => {
  previewDoc.value = null
}

const printDocument = (doc: DocumentEntry): void => {
  if (!doc.file) return
  void router.push({ name: 'dokument-druk', params: { id: doc.id } })
}

/** Pobranie pliku z `docs/to_display` (publiczny URL po synchronizacji). */
const downloadDocument = (doc: DocumentEntry): void => {
  if (!doc.file) return
  const link = document.createElement('a')
  link.href = doc.file
  link.download = doc.file.split('/').pop() ?? doc.name
  link.click()
}
</script>

<template>
  <q-page padding>
    <q-list bordered separator class="q-mb-md">
      <q-item v-for="doc in documents" :key="doc.id">
        <q-item-section>
          <q-item-label>{{ doc.name }}</q-item-label>
          <q-item-label caption>{{ doc.desc }}</q-item-label>
        </q-item-section>
        <q-item-section side>
          <div v-if="doc.file" class="row items-center q-gutter-xs">
            <q-btn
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
              outline
              color="primary"
              no-caps
              icon="mdi-printer-outline"
              :label="t('documents.print')"
              class="q-btn--action"
              :aria-label="`${t('documents.print')}: ${doc.name}`"
              @click="printDocument(doc)"
            />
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
            v-if="previewDoc?.file"
            :src="previewDoc.file"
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
            @click="previewDoc && printDocument(previewDoc)"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-page>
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
</style>
