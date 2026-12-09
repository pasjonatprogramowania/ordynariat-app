<script setup lang="ts">
/** Wynik narzędzi asystenta w dymku: `web_search` (źródła) i `search_documents` (fragmenty). */
import { computed } from 'vue'
import type { ToolCallPart } from 'vue-llm'
import { useI18n } from 'vue-i18n'
import type { DocumentSearchHit, WebSearchOutput, WebSearchResult } from './tools'

const props = defineProps<{ part: ToolCallPart }>()
const { t } = useI18n()

const query = computed(() => {
  const args = props.part.args as { query?: unknown } | null
  return typeof args?.query === 'string' ? args.query : ''
})
const output = computed<WebSearchOutput | null>(() => {
  const value = props.part.result
  if (typeof value !== 'object' || value === null) return null
  return value as WebSearchOutput
})
const results = computed<WebSearchResult[]>(() => {
  const value = output.value
  return value && 'results' in value ? value.results : []
})
const failed = computed(
  () => props.part.state === 'error' || (output.value !== null && 'error' in output.value),
)

const documents = computed(() => props.part.toolName === 'search_documents')
const docResults = computed<DocumentSearchHit[]>(() => {
  const value = props.part.result
  if (typeof value !== 'object' || value === null || !('results' in value)) return []
  return Array.isArray(value.results) ? (value.results as DocumentSearchHit[]) : []
})
const excerpt = (text: string): string => (text.length > 240 ? `${text.slice(0, 240)}…` : text)
const host = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}
</script>

<template>
  <div
    class="assistant-tool"
    :data-testid="documents ? 'assistant-tool-documents' : 'assistant-tool-web-search'"
  >
    <template v-if="documents">
      <p v-if="failed" class="assistant-tool__status" role="status">
        {{ t('assistant.toolDocumentsFailed') }}
      </p>
      <p v-else-if="part.state !== 'result'" class="assistant-tool__status" role="status">
        {{ t('assistant.toolDocumentsSearching') }}
      </p>
      <template v-else-if="docResults.length">
        <p class="assistant-tool__title">{{ t('assistant.toolDocumentsTitle') }}</p>
        <ul class="assistant-tool__list">
          <li
            v-for="(hit, index) in docResults"
            :key="`${hit.documentName}-${index}`"
            class="assistant-tool__doc"
          >
            <p class="assistant-tool__name">{{ hit.documentName }}</p>
            <p class="assistant-tool__snippet">{{ excerpt(hit.text) }}</p>
          </li>
        </ul>
      </template>
      <p v-else class="assistant-tool__status" role="status">{{ t('assistant.toolDocumentsEmpty') }}</p>
    </template>

    <template v-else>
      <p v-if="failed" class="assistant-tool__status" role="status">
        {{ t('assistant.toolSearchFailed') }}
      </p>
      <p v-else-if="part.state !== 'result'" class="assistant-tool__status" role="status">
        {{ t('assistant.toolSearching', { query }) }}
      </p>
      <template v-else-if="results.length">
        <p class="assistant-tool__title">{{ t('assistant.toolSources') }}</p>
        <ul class="assistant-tool__list">
          <li v-for="result in results" :key="result.url">
            <a :href="result.url" target="_blank" rel="noopener noreferrer" class="assistant-tool__link">
              <span class="assistant-tool__name">{{ result.title }}</span>
              <span class="assistant-tool__host">{{ host(result.url) }}</span>
              <span v-if="result.snippet" class="assistant-tool__snippet">{{ result.snippet }}</span>
            </a>
          </li>
        </ul>
      </template>
      <p v-else class="assistant-tool__status" role="status">{{ t('assistant.toolNoResults') }}</p>
    </template>
  </div>
</template>

<style scoped>
.assistant-tool {
  margin: 8px 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--q-chat-chip-bg);
}
.assistant-tool__status {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--q-chat-meta);
}
/* Etykieta wiersza narzędzia, nie nagłówek: wielkość body + waga 600 (wyjątek od 1,5×, audyt #414). */
.assistant-tool__title {
  margin: 0;
  font-size: var(--fs-md);
  color: var(--q-chat-meta);
}
.assistant-tool__title {
  font-weight: 600;
}
.assistant-tool__list {
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}
.assistant-tool__doc {
  padding: 6px 0;
}
.assistant-tool__doc + .assistant-tool__doc {
  border-top: 1px solid var(--q-chat-poll-track);
}
.assistant-tool__link {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 44px;
  padding: 6px 0;
  color: var(--q-chat-bubble-in-text);
  text-decoration: none;
}
.assistant-tool__link:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
}
.assistant-tool__name {
  margin: 0;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.assistant-tool__host,
.assistant-tool__snippet {
  margin: 0;
  font-size: var(--fs-xs);
  color: var(--q-chat-meta);
}
</style>
