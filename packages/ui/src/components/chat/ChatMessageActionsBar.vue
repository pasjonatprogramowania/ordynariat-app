<script setup lang="ts">
/**
 * Pasek akcji wiadomości na dole czatu (poza popupem reakcji nad wiadomością).
 * Pokazuje się po kliknięciu "3 kropki" albo po dłuższym przytrzymaniu
 * wiadomości na telefonie; wariant mobilny używa tego samego wzorca co pasek
 * akcji w panelu organizatora (`utd-admin-bar`).
 */
import type { ChatMessage } from '@ordynariat/shared'
import { QBtn } from 'quasar'
import { useChatText } from './useChatText.js'

defineProps<{
  message: ChatMessage | null
  canPin?: boolean
  canPublishNews?: boolean
}>()

const emit = defineEmits<{
  (e: 'reply'): void
  (e: 'copy'): void
  (e: 'pin'): void
  (e: 'publishNews'): void
  (e: 'close'): void
}>()

const { t } = useChatText()
</script>

<template>
  <div
    v-if="message"
    class="chat-actions-bar"
    role="toolbar"
    :aria-label="t('chat.actions.label', 'Akcje wiadomości')"
    aria-live="polite"
    data-testid="chat-actions-bar"
  >
    <div class="chat-actions-bar__label ellipsis">
      {{ message.authorName }}: {{ (message.body || '').slice(0, 80) }}
    </div>
    <div class="row items-center no-wrap q-gutter-x-xs">
      <QBtn
        flat
        round
        icon="mdi-reply"
        data-testid="chat-action-reply"
        :aria-label="t('chat.reply.action', 'Odpowiedz')"
        style="min-width: 44px; min-height: 44px"
        @click="emit('reply')"
      />
      <QBtn
        v-if="message.body"
        flat
        round
        icon="mdi-content-copy"
        data-testid="chat-action-copy"
        :aria-label="t('chat.copy', 'Kopiuj tekst')"
        style="min-width: 44px; min-height: 44px"
        @click="emit('copy')"
      />
      <QBtn
        v-if="canPin"
        flat
        round
        icon="mdi-pin"
        data-testid="chat-action-pin"
        :aria-label="t('chat.pin.pinMessage', 'Przypnij')"
        style="min-width: 44px; min-height: 44px"
        @click="emit('pin')"
      />
      <QBtn
        v-if="canPublishNews && message.body"
        flat
        round
        icon="mdi-newspaper-plus"
        data-testid="chat-action-publish-news"
        :aria-label="t('chat.publishAsNews', 'Opublikuj jako aktualność')"
        style="min-width: 44px; min-height: 44px"
        @click="emit('publishNews')"
      />
      <QBtn
        flat
        round
        icon="mdi-close"
        data-testid="chat-action-close"
        :aria-label="t('chat.actions.close', 'Zamknij')"
        style="min-width: 44px; min-height: 44px"
        @click="emit('close')"
      />
    </div>
  </div>
</template>

<style scoped>
.chat-actions-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-top: 1px solid var(--q-border);
  background: var(--q-chat-bar);
}

.chat-actions-bar__label {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 0.8125rem;
  color: var(--q-chat-meta);
}
</style>
