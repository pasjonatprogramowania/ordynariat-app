<script setup lang="ts">
/**
 * Pasek akcji wiadomości na dole czatu (poza popupem reakcji nad wiadomością).
 * Pokazuje się po kliknięciu "3 kropki" albo po dłuższym przytrzymaniu
 * wiadomości na telefonie. Każda opcja to kolumna: ikona nad opisem słownym;
 * aktywna wiadomość jest wyróżniona w miejscu na liście (podświetlenie),
 * więc pasek nie powtarza jej treści.
 */
import type { ChatMessage } from '@ordynariat/shared'
import { QBtn } from 'quasar'
import { useChatText } from './useChatText.js'

defineProps<{
  message: ChatMessage | null
  canPin?: boolean
  canPublishNews?: boolean
  canDelete?: boolean
}>()

const emit = defineEmits<{
  (e: 'reply'): void
  (e: 'copy'): void
  (e: 'pin'): void
  (e: 'publishNews'): void
  (e: 'delete'): void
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
    <QBtn
      flat
      no-caps
      stack
      icon="mdi-reply"
      class="chat-action-btn"
      :label="t('chat.reply.action', 'Odpowiedz')"
      data-testid="chat-action-reply"
      @click="emit('reply')"
    />
    <QBtn
      v-if="message.body"
      flat
      no-caps
      stack
      icon="mdi-content-copy"
      class="chat-action-btn"
      :label="t('chat.copyShort', 'Kopiuj')"
      :aria-label="t('chat.copy', 'Kopiuj tekst')"
      data-testid="chat-action-copy"
      @click="emit('copy')"
    />
    <QBtn
      v-if="canPin"
      flat
      no-caps
      stack
      icon="mdi-pin"
      class="chat-action-btn"
      :label="t('chat.pin.pinMessage', 'Przypnij')"
      data-testid="chat-action-pin"
      @click="emit('pin')"
    />
    <QBtn
      v-if="canPublishNews && message.body"
      flat
      no-caps
      stack
      icon="mdi-newspaper-plus"
      class="chat-action-btn"
      :label="t('chat.publishAsNewsShort', 'Aktualność')"
      :aria-label="t('chat.publishAsNews', 'Opublikuj jako aktualność')"
      data-testid="chat-action-publish-news"
      @click="emit('publishNews')"
    />
    <QBtn
      v-if="canDelete"
      flat
      no-caps
      stack
      icon="mdi-delete-outline"
      class="chat-action-btn"
      :label="t('chat.delete.action', 'Usuń')"
      data-testid="chat-action-delete"
      @click="emit('delete')"
    />
    <QBtn
      flat
      no-caps
      stack
      icon="mdi-close"
      class="chat-action-btn"
      :label="t('chat.actions.close', 'Zamknij')"
      data-testid="chat-action-close"
      @click="emit('close')"
    />
  </div>
</template>

<style scoped>
.chat-actions-bar {
  display: flex;
  align-items: stretch;
  justify-content: center;
  gap: 2px;
  padding: 4px 8px;
  border-top: 1px solid var(--q-border);
  background: var(--q-chat-bar);
}

/* Każda opcja to kolumna: ikona nad opisem słownym. */
.chat-action-btn {
  min-width: 64px;
  min-height: 56px;
}

.chat-action-btn :deep(.block) {
  font-size: 0.7rem;
  line-height: 1.1;
}

/*
 * Telefon: sześć akcji po 64 px nie mieści się w 360–390 px — pasek centrował się
 * i obcinał pierwszy oraz ostatni przycisk. Siatka trzech kolumn mieści pełne
 * etykiety w dwóch wierszach, bez nachodzenia i bez poziomego przewijania.
 */
@media (max-width: 599px) {
  .chat-actions-bar {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    justify-content: stretch;
  }

  .chat-action-btn {
    width: 100%;
    min-width: 0;
    padding-inline: 4px;
  }

  .chat-action-btn :deep(.block) {
    overflow: hidden;
    font-size: 0.75rem;
    line-height: 1.1;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
</style>
