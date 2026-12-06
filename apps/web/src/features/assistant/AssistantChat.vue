<script setup lang="ts">
/**
 * Rozmowa z asystentem (ADR-0064): `useChat` z `vue-llm`, UI z Quasara, historia w IndexedDB, tekst bez `v-html`.
 * `local`: model w telefonie — osobna historia (nie trafia potem do OpenRoutera), bez wyłączania OpenRoutera.
 */
import { useChat, type LLMProvider } from 'vue-llm'
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AssistantMessages from './AssistantMessages.vue'
import { createAssistantStorage } from './storage'

const props = defineProps<{ provider: LLMProvider; model: string; local?: boolean }>()
const emit = defineEmits<{ disable: [] }>()
const { t } = useI18n()

const storage = createAssistantStorage()
const chatId = props.local ? 'local' : 'default'
const chat = useChat({
  id: chatId,
  provider: props.provider,
  model: () => props.model,
  system: () => t('assistant.systemPrompt'),
  storage,
})

const busy = computed(() => chat.status.value === 'submitted' || chat.status.value === 'streaming')
// Przed wczytaniem historii wysyłka nadpisałaby ją (vue-llm odrzuca spóźniony odczyt).
const canSend = computed(() => chat.isRestored.value && !busy.value && chat.input.value.trim().length > 0)

const visible = computed(() => chat.messages.value.filter((m) => m.role !== 'system'))
const confirmAction = ref<'new' | 'disable' | null>(null)
const confirmOpen = computed({
  get: () => confirmAction.value !== null,
  set: (open: boolean) => {
    if (!open) confirmAction.value = null
  },
})
const suggestions = computed(() => [
  t('assistant.suggestionPlan'),
  t('assistant.suggestionSignup'),
  t('assistant.suggestionMass'),
])
const confirmTitle = computed(() =>
  confirmAction.value === 'new' ? t('assistant.newTitle') : t('assistant.disableTitle'),
)
const confirmBody = computed(() =>
  confirmAction.value === 'new'
    ? t('assistant.newConfirm', { count: visible.value.length })
    : t('assistant.disableConfirm'),
)
const confirmLabel = computed(() =>
  confirmAction.value === 'new' ? t('assistant.clear') : t('assistant.disable'),
)

const send = (): void => {
  if (!canSend.value) return
  void chat.sendMessage()
}
const useSuggestion = (text: string): void => {
  chat.input.value = text
  void nextTick(() => {
    const field = document.querySelector<HTMLElement>('[data-testid="assistant-input"]')
    const input = field?.matches('textarea, input') ? field : field?.querySelector('textarea, input')
    if (input instanceof HTMLElement) input.focus()
  })
}
const newConversation = (): void => {
  chat.stop()
  chat.setMessages([])
}
const askNewConversation = (): void => {
  if (visible.value.length === 0) {
    newConversation()
    return
  }
  confirmAction.value = 'new'
}
const askDisable = (): void => {
  confirmAction.value = 'disable'
}
const confirm = (): void => {
  const action = confirmAction.value
  confirmAction.value = null
  if (action === 'new') newConversation()
  else if (action === 'disable') void disable()
}
// Wyłączenie usuwa też historię z urządzenia (rejestr RODO, cel 14).
const disable = async (): Promise<void> => {
  newConversation()
  await storage.remove(chatId)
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
        icon="mdi-plus"
        class="assistant-chat__action"
        :label="t('assistant.newConversation')"
        data-testid="assistant-new"
        @click="askNewConversation"
      />
      <q-btn
        v-if="!local"
        flat
        no-caps
        no-wrap
        class="assistant-chat__action"
        :label="t('assistant.disable')"
        data-testid="assistant-disable"
        @click="askDisable"
      />
    </div>

    <div class="column q-gutter-y-sm" data-testid="assistant-provider">
      <div class="row items-center q-gutter-x-xs text-caption">
        <q-icon :name="local ? 'mdi-phone' : 'mdi-cloud-outline'" size="18px" />
        <span>{{ local ? t('assistant.modeLocal') : t('assistant.modeOpenRouter') }}</span>
      </div>
      <template v-if="!visible.length">
        <p class="text-body2 q-mb-none" data-testid="assistant-empty">
          {{ local ? t('assistant.emptyLocal') : t('assistant.emptyOpenRouter') }}
        </p>
        <q-btn
          v-for="suggestion in suggestions"
          :key="suggestion"
          flat
          no-caps
          align="left"
          class="assistant-chat__suggestion"
          :label="suggestion"
          @click="useSuggestion(suggestion)"
        />
      </template>
    </div>

    <AssistantMessages v-if="visible.length" :messages="visible" />

    <q-banner
      v-if="chat.error.value"
      role="alert"
      class="bg-negative text-white"
      data-testid="assistant-error"
    >
      {{ local ? chat.error.value.message : t('assistant.error') }}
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

    <q-dialog v-model="confirmOpen">
      <q-card>
        <q-card-section class="text-h6">{{ confirmTitle }}</q-card-section>
        <q-card-section>{{ confirmBody }}</q-card-section>
        <q-card-actions align="right">
          <q-btn
            v-close-popup
            flat
            no-caps
            class="assistant-chat__dialog-btn"
            :label="t('common.cancel')"
            data-testid="assistant-confirm-cancel"
          />
          <q-btn
            color="primary"
            no-caps
            class="assistant-chat__dialog-btn"
            :label="confirmLabel"
            data-testid="assistant-confirm"
            @click="confirm"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.assistant-chat__action,
.assistant-chat__send,
.assistant-chat__suggestion,
.assistant-chat__dialog-btn {
  min-height: 44px;
  min-width: 44px;
}
.assistant-chat__suggestion {
  justify-content: flex-start;
}
.assistant-chat__composer {
  position: sticky;
  bottom: 0;
  padding: 8px 0 calc(8px + env(safe-area-inset-bottom));
  background: var(--q-chat-bg);
}
</style>
