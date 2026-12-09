<script setup lang="ts">
/**
 * Treść odpowiedzi modelu: `MessageParts` z `vue-llm` renderuje Markdown przez `renderMarkdown`
 * (escapuje HTML), a każdy blok kodu dostaje przycisk kopiowania (ADR-0066).
 */
import { MessageParts, renderMarkdown } from 'vue-llm/components'
import type { UIMessage } from 'vue-llm'
import { useI18n } from 'vue-i18n'
import { onBeforeUnmount, ref } from 'vue'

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
  const button = event.target instanceof Element ? event.target.closest('[data-assistant-copy]') : null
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
    <MessageParts :message="message" :render="render" />
    <p v-if="copied" class="assistant-markdown__done" role="status">{{ t('assistant.copied') }}</p>
  </div>
</template>

<style scoped>
.assistant-markdown__done {
  margin: 4px 0 0;
  font-size: var(--fs-xs);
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
  top: 4px;
  right: 4px;
  min-width: 44px;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--q-chat-poll-track);
  border-radius: 8px;
  background: var(--q-chat-bar);
  color: var(--q-chat-bubble-in-text);
  font: inherit;
  font-size: var(--fs-xs);
}
.assistant-code__copy:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
}
.assistant-markdown pre {
  overflow-x: auto;
  margin: 0;
  padding: 52px 12px 12px;
  border-radius: 8px;
  background: var(--q-chat-chip-bg);
}
.assistant-markdown code {
  font-size: var(--fs-sm);
}
.vue-llm-markdown > :first-child {
  margin-top: 0;
}
.vue-llm-markdown > :last-child {
  margin-bottom: 0;
}
.assistant-markdown a {
  color: inherit;
  text-decoration: underline;
}
.assistant-markdown table {
  display: block;
  max-width: 100%;
  overflow-x: auto;
}
.assistant-markdown img {
  max-width: 100%;
  height: auto;
}
</style>
