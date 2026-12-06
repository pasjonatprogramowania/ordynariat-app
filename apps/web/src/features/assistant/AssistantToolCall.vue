<script setup lang="ts">
/** Wynik narzędzia `web_search` w dymku odpowiedzi: stan szukania i lista źródeł (ADR-0064 pkt 3). */
import { computed } from 'vue'
import type { ToolCallPart } from 'vue-llm'
import { useI18n } from 'vue-i18n'
import type { WebSearchOutput, WebSearchResult } from './tools'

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
const host = (url: string): string => {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}
</script>

<template>
  <div class="assistant-tool" data-testid="assistant-tool-web-search">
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
  </div>
</template>

<style scoped>
.assistant-tool {
  margin: 8px 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--q-chat-chip-bg);
}
.assistant-tool__status,
.assistant-tool__title {
  margin: 0;
  font-size: 12px;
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
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.assistant-tool__host,
.assistant-tool__snippet {
  font-size: 12px;
  color: var(--q-chat-meta);
}
</style>
