<script setup lang="ts">
/** Dymki rozmowy z asystentem: sam tekst (bez `v-html`), kolory z tokenów czatu. */
import type { UIMessage } from 'vue-llm'
import { useI18n } from 'vue-i18n'

defineProps<{ messages: UIMessage[] }>()
const { t } = useI18n()

const textOf = (m: UIMessage): string => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('')
</script>

<template>
  <div class="column q-gutter-y-sm" role="log" aria-live="polite" data-testid="assistant-messages">
    <div
      v-for="m in messages"
      :key="m.id"
      role="article"
      :aria-label="m.role === 'user' ? t('assistant.you') : t('assistant.name')"
      class="assistant-chat__bubble"
      :class="m.role === 'user' ? 'assistant-chat__bubble--mine' : 'assistant-chat__bubble--reply'"
      :data-testid="m.role === 'user' ? 'assistant-msg-user' : 'assistant-msg-reply'"
    >
      {{ textOf(m) || '…' }}
    </div>
  </div>
</template>

<style scoped>
.assistant-chat__bubble {
  max-width: 85%;
  padding: 10px 14px;
  border-radius: 14px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.assistant-chat__bubble--mine {
  align-self: flex-end;
  background: var(--q-chat-bubble-out);
  color: var(--q-chat-bubble-out-text);
}
.assistant-chat__bubble--reply {
  align-self: flex-start;
  background: var(--q-chat-bubble-in);
  color: var(--q-chat-bubble-in-text);
}
</style>
