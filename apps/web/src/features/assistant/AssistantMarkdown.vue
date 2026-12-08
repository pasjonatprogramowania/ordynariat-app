<script setup lang="ts">
/**
 * Treść odpowiedzi modelu: `MessageParts` z `vue-llm` renderuje Markdown przez `renderMarkdown`
 * (escapuje HTML), a każdy blok kodu dostaje przycisk kopiowania (ADR-0065).
 */
import { MessageParts, renderMarkdown } from 'vue-llm/components'
import type { UIMessage } from 'vue-llm'
import { useI18n } from 'vue-i18n'
import { onBeforeUnmount, ref } from 'vue'
import AssistantToolCall from './AssistantToolCall.vue'

defineProps<{ message: UIMessage }>()
const { t } = useI18n()
const copied = ref(false)
let timer: ReturnType<typeof setTimeout> | null = null
onBeforeUnmount(() => timer && clearTimeout(timer))

// `render` musi być stabilne: StreamMarkdown woła je przy każdym fragmencie strumienia.
const render = (markdown: string): string =>
  renderMarkdown(markdown).replace(
    /<pre>([\s\S]*?)<\/pre>/g,
    (_all, body: string) =>
      `<div class="assistant-code"><pre>${body}</pre>` +
      `<button type="button" class="assistant-code__copy" data-assistant-copy>${t('assistant.copyCode')}</button></div>`,
  )

const copy = async (event: MouseEvent): Promise<void> => {
  const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-assistant-copy]')
  const code = button?.parentElement?.querySelector('code')?.textContent
  if (!button || !code) return
  try {
    await navigator.clipboard.writeText(code)
    copied.value = true
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => (copied.value = false), 2000)
  } catch {
    // Schowek zablokowany przez przeglądarkę: użytkownik może zaznaczyć kod ręcznie.
  }
}
</script>

<template>
  <div class="assistant-markdown" @click="copy">
    <MessageParts :message="message" :render="render">
      <template #tool="{ part }">
        <AssistantToolCall v-if="part.toolName === 'web_search'" :part="part" />
      </template>
    </MessageParts>
    <p v-if="copied" class="assistant-markdown__done" role="status">{{ t('assistant.copied') }}</p>
  </div>
</template>

<style scoped>
.assistant-markdown__done {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--q-chat-meta);
}
</style>

<style>
/* Klasy `vue-llm-*` i bloków kodu: poza `scoped`, bo HTML powstaje w `innerHTML`. */
.assistant-code {
  position: relative;
}
.assistant-code__copy {
  position: absolute;
  top: 6px;
  right: 6px;
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--q-chat-poll-track);
  border-radius: 8px;
  background: var(--q-chat-bar);
  color: var(--q-chat-bubble-in-text);
  font: inherit;
  font-size: 12px;
}
.assistant-code__copy:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
}
.assistant-markdown pre {
  overflow-x: auto;
  margin: 0;
  /* Miejsce na przycisk kopiowania w prawym górnym rogu. */
  padding: 12px 88px 12px 12px;
  border-radius: 8px;
  background: var(--q-chat-chip-bg);
}
.assistant-markdown code {
  font-size: 13px;
}
.assistant-markdown > :first-child {
  margin-top: 0;
}
.assistant-markdown > :last-child {
  margin-bottom: 0;
}
</style>
