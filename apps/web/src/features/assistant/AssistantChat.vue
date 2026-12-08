<script setup lang="ts">
/**
 * Rozmowa z asystentem (ADR-0064): widok nad `useAssistantChat`; treść modelu renderowana przez `vue-llm` (ADR-0066).
 * `local`: model w telefonie — bez wyłączania OpenRoutera, inny pusty stan.
 */
import { useI18n } from 'vue-i18n'
import type { LLMProvider } from 'vue-llm'
import AssistantActions from './AssistantActions.vue'
import AssistantMessages from './AssistantMessages.vue'
import { useAssistantChat } from './useAssistantChat'

const props = defineProps<{ provider: LLMProvider; model: string; local?: boolean }>()
const emit = defineEmits<{ disable: [] }>()
const { t } = useI18n()

const {
  chat,
  busy,
  canSend,
  visible,
  showRegenerate,
  container,
  isAtBottom,
  scrollToBottom,
  send,
  regenerate,
  retry,
  newConversation,
  clear,
} = useAssistantChat({ provider: props.provider, model: () => props.model, local: props.local === true })

// Funkcja ref: element listy dla useAutoScroll (vue-llm); szablon nie widzi typów DOM.
const setScroll = (el: unknown): void => {
  container.value = el instanceof HTMLElement ? el : null
}
const disable = async (): Promise<void> => {
  await clear()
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
        v-if="!local"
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

    <div
      :ref="setScroll"
      class="assistant-chat__scroll"
      role="region"
      tabindex="0"
      :aria-label="t('assistant.messages')"
      :aria-busy="busy"
    >
      <div v-if="!visible.length" class="assistant-chat__empty" data-testid="assistant-empty">
        <q-icon name="mdi-chat-question-outline" size="32" aria-hidden="true" />
        <p class="assistant-chat__empty-title">{{ t('assistant.emptyTitle') }}</p>
        <p class="text-body2 q-mb-none">
          {{ local ? t('assistant.emptyLocal') : t('assistant.emptyOpenRouter') }}
        </p>
      </div>
      <AssistantMessages v-else :messages="visible" />
    </div>
    <p v-if="busy" class="assistant-chat__status" role="status">{{ t('assistant.thinking') }}</p>

    <AssistantActions
      :show-regenerate="showRegenerate"
      :show-scroll-bottom="!isAtBottom"
      @regenerate="regenerate"
      @bottom="scrollToBottom('smooth')"
    />

    <q-banner
      v-if="chat.error.value"
      role="alert"
      class="bg-negative text-white"
      data-testid="assistant-error"
    >
      {{ local ? chat.error.value.message : t('assistant.error') }}
      <template #action>
        <q-btn
          flat
          no-caps
          class="assistant-chat__action"
          :label="t('assistant.retry')"
          data-testid="assistant-retry"
          @click="retry"
        />
      </template>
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
.assistant-chat__scroll {
  max-height: 60vh;
  overflow-y: auto;
}
.assistant-chat__empty {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 32px 16px;
  text-align: center;
  color: var(--q-chat-meta);
}
.assistant-chat__empty-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--q-chat-bubble-in-text);
}
.assistant-chat__status {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.assistant-chat__action,
.assistant-chat__send {
  min-height: 44px;
  min-width: 44px;
}
.assistant-chat__composer {
  position: sticky;
  bottom: 0;
  padding: 8px 0 calc(8px + env(safe-area-inset-bottom));
  background: var(--q-chat-bg);
}
</style>
