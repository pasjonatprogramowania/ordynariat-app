<script setup lang="ts">
/** Rozmowa z asystentem (ADR-0064): `useChat` z `vue-llm`, UI z Quasara, historia w IndexedDB, tekst bez `v-html`. */
import { useChat, type UIMessage } from 'vue-llm'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { createOpenRouterProvider } from './provider'
import { createAssistantStorage } from './storage'

const props = defineProps<{ apiKey: string; model: string }>()
const emit = defineEmits<{ disable: [] }>()
const { t } = useI18n()

const storage = createAssistantStorage()
const chat = useChat({
  id: 'default',
  provider: createOpenRouterProvider(props.apiKey),
  model: () => props.model,
  system: () => t('assistant.systemPrompt'),
  storage,
})

const busy = computed(() => chat.status.value === 'submitted' || chat.status.value === 'streaming')
// Przed wczytaniem historii wysyłka nadpisałaby ją (vue-llm odrzuca spóźniony odczyt).
const canSend = computed(() => chat.isRestored.value && !busy.value && chat.input.value.trim().length > 0)

const textOf = (m: UIMessage): string => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('')
const visible = computed(() => chat.messages.value.filter((m) => m.role !== 'system'))

const send = (): void => {
  if (!canSend.value) return
  void chat.sendMessage()
}
const newConversation = (): void => {
  chat.stop()
  chat.setMessages([])
}
// Wyłączenie usuwa też historię z urządzenia (rejestr RODO, cel 14).
const disable = async (): Promise<void> => {
  newConversation()
  await storage.remove('default')
  emit('disable')
}
</script>

<template>
  <div class="column q-gutter-y-md">
    <div class="row wrap items-center justify-between">
      <q-btn
        flat
        no-caps
        no-wrap
        padding="sm"
        icon="mdi-plus"
        class="assistant-chat__action"
        :label="t('assistant.newConversation')"
        data-testid="assistant-new"
        @click="newConversation"
      />
      <q-btn
        flat
        no-caps
        no-wrap
        padding="sm"
        class="assistant-chat__action"
        :label="t('assistant.disable')"
        data-testid="assistant-disable"
        @click="disable"
      />
    </div>

    <p v-if="!visible.length" class="text-body2" data-testid="assistant-empty">
      {{ t('assistant.emptyOpenRouter') }}
    </p>

    <div v-else class="column q-gutter-y-sm" role="log" aria-live="polite" data-testid="assistant-messages">
      <div
        v-for="m in visible"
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

    <q-banner
      v-if="chat.error.value"
      role="alert"
      class="bg-negative text-white"
      data-testid="assistant-error"
    >
      {{ t('assistant.error') }}
    </q-banner>

    <form class="row items-end no-wrap q-gutter-x-sm assistant-chat__composer" @submit.prevent="send">
      <q-input
        v-model="chat.input.value"
        class="col"
        outlined
        autogrow
        :label="t('assistant.inputLabel')"
        data-testid="assistant-input"
        @keydown.enter.exact.prevent="send"
      />
      <q-btn
        round
        unelevated
        color="primary"
        class="assistant-chat__send"
        :icon="busy ? 'mdi-stop' : 'mdi-send'"
        :type="busy ? 'button' : 'submit'"
        :disable="!busy && !canSend"
        :aria-label="busy ? t('assistant.stop') : t('assistant.send')"
        :data-testid="busy ? 'assistant-stop' : 'assistant-send'"
        @click="busy && chat.stop()"
      />
    </form>
  </div>
</template>

<style scoped>
.assistant-chat__action,
.assistant-chat__send {
  min-height: 44px;
  min-width: 44px;
}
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
.assistant-chat__composer {
  position: sticky;
  bottom: 0;
  padding: 8px 0 calc(8px + env(safe-area-inset-bottom));
  background: var(--q-chat-bg);
}
</style>
