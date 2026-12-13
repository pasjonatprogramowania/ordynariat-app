<script setup lang="ts">
/**
 * Rozmowa z asystentem (ADR-0064): widok nad `useAssistantChat`; treść modelu renderowana przez `vue-llm` (ADR-0066).
 * `local`: model w telefonie — bez wyłączania OpenRoutera, inny pusty stan.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { LLMProvider } from 'vue-llm'
import AssistantActions from './AssistantActions.vue'
import AssistantMessages from './AssistantMessages.vue'
import { CloudflareAiClientError } from './cloudflareProvider'
import { useAssistantChat } from './useAssistantChat'

const props = defineProps<{
  provider: LLMProvider
  model: string
  local?: boolean
  providerLabel?: string
  emptyHint?: string
}>()
const emit = defineEmits<{ disable: []; switchLocal: []; switchOpenRouter: [] }>()
const { t } = useI18n()

const {
  chat,
  busy,
  canSend,
  disabling,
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
  if (disabling.value) return
  await clear()
  emit('disable')
}
const isCloudflare = computed(() => props.provider.id === 'cloudflare')
const cloudflareFallbackText = computed(() => {
  const err = chat.error.value
  if (!err || !isCloudflare.value) return ''
  if (err instanceof CloudflareAiClientError) {
    if (err.code === 'RATE_LIMITED') return t('assistant.cloudflareRateLimited')
    if (err.code === 'OFFLINE') return t('assistant.cloudflareOffline')
  }
  return err.message || t('assistant.error')
})

// Rodzaj zmienia się tylko przy otwarciu - treść nie przeskakuje podczas animacji zamykania.
const confirmAction = ref<'new' | 'disable'>('new')
const confirmOpen = ref(false)
const confirmTitle = computed(() =>
  confirmAction.value === 'new'
    ? t('assistant.newTitle')
    : isCloudflare.value
      ? t('assistant.disableCloudflareTitle')
      : t('assistant.disableTitle'),
)
const confirmBody = computed(() =>
  confirmAction.value === 'new'
    ? t('assistant.newConfirm', { count: visible.value.length })
    : isCloudflare.value
      ? t('assistant.disableCloudflareConfirm')
      : t('assistant.disableConfirm'),
)
const confirmLabel = computed(() =>
  confirmAction.value === 'new'
    ? t('assistant.clear')
    : isCloudflare.value
      ? t('assistant.disableCloudflare')
      : t('assistant.disable'),
)
const askNewConversation = (): void => {
  if (visible.value.length === 0) {
    newConversation()
    return
  }
  confirmAction.value = 'new'
  confirmOpen.value = true
}
const askDisable = (): void => {
  confirmAction.value = 'disable'
  confirmOpen.value = true
}
const confirm = (): void => {
  confirmOpen.value = false
  if (confirmAction.value === 'new') newConversation()
  else void disable()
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
        :disable="disabling"
        @click="askNewConversation"
      />
      <q-btn
        v-if="!local"
        flat
        no-caps
        no-wrap
        class="assistant-chat__action"
        :label="isCloudflare ? t('assistant.disableCloudflare') : t('assistant.disable')"
        data-testid="assistant-disable"
        :disable="disabling"
        @click="askDisable"
      />
    </div>

    <div class="row items-center q-gutter-x-xs text-caption" data-testid="assistant-provider">
      <q-icon :name="local ? 'mdi-phone' : 'mdi-cloud-outline'" size="18px" aria-hidden="true" />
      <span>{{
        props.providerLabel || (local ? t('assistant.modeLocal') : t('assistant.modeOpenRouter'))
      }}</span>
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
          {{ props.emptyHint || (local ? t('assistant.emptyLocal') : t('assistant.emptyOpenRouter')) }}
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
      v-if="chat.error.value && isCloudflare"
      role="alert"
      class="bg-warning text-dark"
      data-testid="assistant-cf-fallback-banner"
    >
      {{ cloudflareFallbackText }}
      <template #action>
        <q-btn
          flat
          no-caps
          class="assistant-chat__action"
          :label="t('assistant.backToLocal')"
          data-testid="assistant-fallback-local-btn"
          @click="emit('switchLocal')"
        />
        <q-btn
          flat
          no-caps
          class="assistant-chat__action"
          :label="t('assistant.modeOpenRouter')"
          data-testid="assistant-fallback-openrouter-btn"
          @click="emit('switchOpenRouter')"
        />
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

    <q-banner
      v-else-if="chat.error.value"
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
  font-size: var(--fs-lg);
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
.assistant-chat__send,
.assistant-chat__dialog-btn {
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
