<script setup lang="ts">
/** Dymki rozmowy z asystentem: pytanie jako tekst, odpowiedź jako Markdown (ADR-0066). */
import type { ToolCallPart, UIMessage } from 'vue-llm'
import { useI18n } from 'vue-i18n'
import AssistantDeviceToolCard from './AssistantDeviceToolCard.vue'
import AssistantMarkdown from './AssistantMarkdown.vue'
import AssistantToolCall from './AssistantToolCall.vue'
import { DEVICE_TOOL_NAMES } from './deviceToolNames'

const props = withDefaults(defineProps<{ messages: UIMessage[]; local?: boolean }>(), { local: false })
const { t } = useI18n()

const textOf = (m: UIMessage): string => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('')
const toolParts = (m: UIMessage): ToolCallPart[] =>
  m.parts.filter((p): p is ToolCallPart => p.type === 'tool-call')
/** Karta urządzenia tylko w trybie lokalnym (#447): w OpenRouter takie wywołanie to zwykłe narzędzie z błędem. */
const isDeviceTool = (name: string): boolean => props.local && DEVICE_TOOL_NAMES.includes(name)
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
      <span v-if="m.role === 'user'">{{ textOf(m) || '…' }}</span>
      <template v-else>
        <template v-for="part in toolParts(m)" :key="part.toolCallId">
          <AssistantDeviceToolCard v-if="isDeviceTool(part.toolName)" :part="part" />
          <AssistantToolCall v-else :part="part" />
        </template>
        <span v-if="m.parts.length === 0">…</span>
        <AssistantMarkdown v-else :message="m" />
      </template>
    </div>
  </div>
</template>

<style scoped>
.assistant-chat__bubble {
  max-width: 85%;
  padding: 10px 14px;
  border-radius: 14px;
  overflow-wrap: anywhere;
}
.assistant-chat__bubble--mine {
  align-self: flex-end;
  white-space: pre-wrap;
  background: var(--q-chat-bubble-out);
  color: var(--q-chat-bubble-out-text);
}
.assistant-chat__bubble--reply {
  align-self: flex-start;
  background: var(--q-chat-bubble-in);
  color: var(--q-chat-bubble-in-text);
}
</style>
