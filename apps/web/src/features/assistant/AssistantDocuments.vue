<script setup lang="ts">
/**
 * Dokumenty do lokalnego RAG (ADR-0064 pkt 4): import PDF/notatki, lista i usuwanie.
 * Plik nigdy nie idzie na serwer; tekst i fragmenty zostają w IndexedDB urządzenia.
 * Mały przycisk z licznikiem w pasku asystenta otwiera okno z listą; `pick()` używa spinacz w polu pytania.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { listDocuments, type AssistantDocument } from './documents'
import { DOCUMENT_ACCEPT } from './extract'
import { deleteDocument, importDocument } from './rag'

const { t } = useI18n()
const docs = ref<AssistantDocument[]>([])
const busy = ref(false)
const error = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const pendingDelete = ref<AssistantDocument | null>(null)
const confirming = ref(false)
const open = ref(false)

/** Otwiera systemowy wybór pliku (spinacz w polu pytania). */
const pick = (): void => fileInput.value?.click()
/** Otwiera okno dokumentów (pozycja w menu ☰ na telefonie). */
const show = (): void => {
  open.value = true
}
const count = computed(() => docs.value.length)
defineExpose({ pick, show, count })

const ERROR_KEYS: Record<string, string> = {
  empty: 'documentErrorEmpty',
  tooLarge: 'documentErrorTooLarge',
  unsupported: 'documentErrorUnsupported',
  noText: 'documentErrorNoText',
}

const refresh = async (): Promise<void> => {
  try {
    docs.value = await listDocuments()
  } catch {
    docs.value = []
  }
}

onMounted(refresh)

const add = async (event: Event): Promise<void> => {
  const input = event.target as HTMLInputElement
  const files = [...(input.files ?? [])]
  input.value = ''
  if (!files.length) return
  busy.value = true
  error.value = ''
  try {
    for (const file of files) await importDocument(file)
    await refresh()
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : ''
    error.value = t(`assistant.${ERROR_KEYS[code] ?? 'documentErrorFailed'}`)
  } finally {
    busy.value = false
    // Po imporcie spinaczem okno pokazuje wynik albo błąd; inaczej zmiana byłaby niewidoczna.
    open.value = true
  }
}

const askDelete = (doc: AssistantDocument): void => {
  pendingDelete.value = doc
  confirming.value = true
}

const remove = async (): Promise<void> => {
  const doc = pendingDelete.value
  confirming.value = false
  if (!doc) return
  try {
    await deleteDocument(doc.id)
  } finally {
    pendingDelete.value = null
    await refresh()
  }
}
</script>

<template>
  <q-btn
    flat
    no-caps
    no-wrap
    icon="mdi-file-document-outline"
    class="assistant-docs__open"
    :loading="busy"
    :aria-label="t('assistant.documentsOpen', { count: docs.length })"
    data-testid="assistant-docs-open"
    @click="open = true"
  >
    <span class="gt-xs q-ml-sm">{{ t('assistant.documentsTitle') }}</span
    >{{ ' ' }}<span class="assistant-docs__count q-ml-sm" aria-hidden="true">{{ docs.length }}</span>
  </q-btn>
  <input
    ref="fileInput"
    type="file"
    class="hidden"
    :accept="DOCUMENT_ACCEPT"
    multiple
    data-testid="assistant-docs-input"
    @change="add"
  />
  <p v-if="busy && !open" class="assistant-docs__sr" role="status">
    {{ t('assistant.documentsProcessing') }}
  </p>

  <q-dialog v-model="open" position="bottom">
    <q-card class="assistant-docs" data-testid="assistant-docs">
      <q-card-section class="assistant-docs__body">
        <h2 class="assistant-docs__dialog-title">{{ t('assistant.documentsTitle') }}</h2>
        <p class="assistant-docs__hint">{{ t('assistant.documentsHint') }}</p>
        <q-btn
          flat
          no-caps
          icon="mdi-paperclip"
          class="assistant-docs__add"
          :label="t('assistant.documentsAdd')"
          :loading="busy"
          data-testid="assistant-docs-add"
          @click="pick"
        />
        <p v-if="busy" class="assistant-docs__meta" role="status">{{ t('assistant.documentsProcessing') }}</p>
        <p v-if="error" class="assistant-docs__error" role="alert">{{ error }}</p>
        <p v-if="!docs.length && !busy" class="assistant-docs__empty">{{ t('assistant.documentsEmpty') }}</p>
        <ul v-else class="assistant-docs__list">
          <li v-for="doc in docs" :key="doc.id" class="assistant-docs__item">
            <span class="assistant-docs__name">{{ doc.name }}</span>
            <span class="assistant-docs__meta">{{
              t('assistant.documentsChunks', { count: doc.chunks.length })
            }}</span>
            <q-btn
              flat
              round
              icon="mdi-trash-can-outline"
              class="assistant-docs__delete"
              :aria-label="t('assistant.documentsDelete')"
              :data-testid="`assistant-doc-delete-${doc.id}`"
              @click="askDelete(doc)"
            />
          </li>
        </ul>
        <p class="assistant-docs__note">{{ t('assistant.documentsLocalOnly') }}</p>
      </q-card-section>
      <q-card-actions align="right">
        <q-btn v-close-popup flat no-caps class="assistant-docs__action" :label="t('common.close')" />
      </q-card-actions>
    </q-card>
  </q-dialog>

  <q-dialog v-model="confirming">
    <q-card>
      <q-card-section>
        <h2 class="assistant-docs__dialog-title">{{ t('assistant.documentsDeleteTitle') }}</h2>
        <p class="q-mb-none">
          {{ t('assistant.documentsDeleteConfirm', { name: pendingDelete?.name ?? '' }) }}
        </p>
      </q-card-section>
      <q-card-actions align="right">
        <q-btn v-close-popup flat no-caps class="assistant-docs__action" :label="t('common.cancel')" />
        <q-btn
          unelevated
          no-caps
          color="negative"
          class="assistant-docs__action"
          :label="t('assistant.documentsDelete')"
          data-testid="assistant-doc-delete-confirm"
          @click="remove"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<style scoped>
.assistant-docs {
  width: 100%;
  max-width: 720px;
  padding-bottom: env(safe-area-inset-bottom);
  border-radius: 16px 16px 0 0;
}
.assistant-docs__open {
  min-height: 44px;
  min-width: 44px;
  border-radius: 12px;
}
.assistant-docs__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.assistant-docs__count {
  min-width: 22px;
  padding: 0 6px;
  border-radius: 11px;
  background: var(--q-chat-chip-bg);
  color: var(--q-chat-bubble-in-text);
  font-size: var(--fs-xs);
  text-align: center;
}
.assistant-docs__body {
  padding: 16px 16px 8px;
}
.assistant-docs__hint,
.assistant-docs__note,
.assistant-docs__meta,
.assistant-docs__empty {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--q-chat-meta);
}
.assistant-docs__add,
.assistant-docs__action {
  min-height: 44px;
}
.assistant-docs__add {
  margin: 4px 0;
}
.assistant-docs__list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.assistant-docs__item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  border-top: 1px solid var(--q-chat-poll-track);
}
.assistant-docs__name {
  flex: 1;
  overflow-wrap: anywhere;
  color: var(--q-chat-bubble-in-text);
}
.assistant-docs__delete {
  min-height: 44px;
  min-width: 44px;
}
.assistant-docs__error {
  margin: 0;
  color: var(--q-negative);
}
.assistant-docs__note {
  margin-top: 8px;
}
.assistant-docs__dialog-title {
  margin: 0 0 8px;
  font-size: var(--fs-lg);
}
</style>
