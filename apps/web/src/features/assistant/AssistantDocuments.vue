<script setup lang="ts">
/**
 * Dokumenty do lokalnego RAG (ADR-0064 pkt 4): import PDF/notatki, lista i usuwanie.
 * Plik nigdy nie idzie na serwer; tekst i fragmenty zostają w IndexedDB urządzenia.
 */
import { onMounted, ref } from 'vue'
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
  <details class="assistant-docs">
    <summary class="assistant-docs__summary">
      <span class="assistant-docs__title">{{ t('assistant.documentsTitle') }}</span>
      <span class="assistant-docs__count">{{ docs.length }}</span>
      <q-icon name="mdi-chevron-down" size="20" class="assistant-docs__chevron" aria-hidden="true" />
    </summary>

    <div class="assistant-docs__body">
      <p class="assistant-docs__hint">{{ t('assistant.documentsHint') }}</p>
      <q-btn
        flat
        no-caps
        icon="mdi-paperclip"
        class="assistant-docs__add"
        :label="t('assistant.documentsAdd')"
        :loading="busy"
        data-testid="assistant-docs-add"
        @click="fileInput?.click()"
      />
      <input
        ref="fileInput"
        type="file"
        class="hidden"
        :accept="DOCUMENT_ACCEPT"
        multiple
        data-testid="assistant-docs-input"
        @change="add"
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
    </div>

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
  </details>
</template>

<style scoped>
.assistant-docs {
  border: 1px solid var(--q-chat-poll-track);
  border-radius: 12px;
  background: var(--q-chat-bar);
}
.assistant-docs__summary {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 12px;
  cursor: pointer;
  list-style: none;
}
.assistant-docs__summary::-webkit-details-marker {
  display: none;
}
.assistant-docs__summary:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
  border-radius: 12px;
}
.assistant-docs__title {
  font-weight: 600;
  color: var(--q-chat-bubble-in-text);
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
.assistant-docs__chevron {
  margin-left: auto;
  color: var(--q-chat-meta);
  transition: transform 150ms ease-out;
}
.assistant-docs[open] .assistant-docs__chevron {
  transform: rotate(180deg);
}
@media (prefers-reduced-motion: reduce) {
  .assistant-docs__chevron {
    transition: none;
  }
}
.assistant-docs__body {
  padding: 0 12px 12px;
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
