<script setup lang="ts">
/**
 * Rozmowa z asystentem (ADR-0064): widok nad `useAssistantChat`; treść modelu renderowana przez `vue-llm` (ADR-0066).
 * `local`: model w telefonie — inny pusty stan. Pasek (nowa rozmowa, dokumenty, model) jest w widoku,
 * który woła wystawione `newConversation`, `showHistory` i `askDisable`; spinacz emituje `attach`.
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { LLMProvider } from 'vue-llm'
import type { AssistantLocalModelKey, AssistantPhase } from '@ordynariat/shared'
import { useElapsedSeconds } from '@/composables/useElapsedSeconds'
import AssistantActions from './AssistantActions.vue'
import AssistantMessages from './AssistantMessages.vue'
import { CloudflareAiClientError } from './cloudflareProvider'
import { useAssistantChat } from './useAssistantChat'

const props = defineProps<{
  provider: LLMProvider
  model: string
  local?: boolean
  phase?: AssistantPhase
  phaseToolName?: string | null
  localModelKey?: AssistantLocalModelKey
  emptyHint?: string
}>()
const emit = defineEmits<{ disable: []; attach: []; switchLocal: []; switchOpenRouter: [] }>()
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
  history,
  openConversation,
  removeConversation,
  clear,
} = useAssistantChat({ provider: props.provider, model: () => props.model, local: props.local === true })

const elapsed = useElapsedSeconds(() => busy.value)

/** Aktywne wywołanie narzędzia z ostatniej wiadomości (np. wyszukiwanie lub dane w telefonie). */
const activeMessageTool = computed(() => {
  const last = visible.value.at(-1)
  if (!last || last.role !== 'assistant') return null
  const pending = last.parts.find(
    (part) => part.type === 'tool-call' && (part.state === 'running' || part.state === 'pending'),
  )
  return pending && pending.type === 'tool-call' ? pending.toolName : null
})

const effectivePhase = computed<Exclude<AssistantPhase, 'idle'>>(() => {
  if (activeMessageTool.value) return 'tool-call'
  if (props.phase && props.phase !== 'idle') return props.phase
  if (chat.status.value === 'streaming') return 'responding'
  return 'thinking'
})

const effectiveToolName = computed(() => activeMessageTool.value ?? props.phaseToolName ?? null)

const phaseLabel = computed(() => {
  if (effectivePhase.value === 'loading') return t('assistant.phaseLoading')
  if (effectivePhase.value === 'responding') return t('assistant.phaseResponding')
  if (effectivePhase.value === 'tool-call') {
    if (effectiveToolName.value === 'web_search') return t('assistant.phaseToolWeb')
    if (effectiveToolName.value === 'search_documents') return t('assistant.phaseToolDocs')
    if (effectiveToolName.value) return t('assistant.phaseToolDevice')
    return t('assistant.phaseTool')
  }
  return t('assistant.phaseThinking')
})

const phaseEta = computed(() => {
  if (!props.local) return t('assistant.etaRemote')
  if (effectivePhase.value === 'tool-call') return t('assistant.etaTool')
  const heavy =
    props.localModelKey !== undefined && props.localModelKey !== 'small' && props.localModelKey !== 'standard'
  if (effectivePhase.value === 'loading') {
    return t(heavy ? 'assistant.etaLoadingMedium' : 'assistant.etaLoadingSmall')
  }
  if (effectivePhase.value === 'responding') {
    return t(heavy ? 'assistant.etaRespondingMedium' : 'assistant.etaRespondingSmall')
  }
  return t(heavy ? 'assistant.etaThinkingMedium' : 'assistant.etaThinkingSmall')
})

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

// Wyłączenie trybu zdalnego usuwa rozmowę (i w OpenRouterze klucz), więc wymaga potwierdzenia.
const confirmOpen = ref(false)
const confirmTitle = computed(() =>
  isCloudflare.value ? t('assistant.disableCloudflareTitle') : t('assistant.disableTitle'),
)
const confirmBody = computed(() =>
  isCloudflare.value ? t('assistant.disableCloudflareConfirm') : t('assistant.disableConfirm'),
)
const confirmLabel = computed(() =>
  isCloudflare.value ? t('assistant.disableCloudflare') : t('assistant.disable'),
)
const askDisable = (): void => {
  confirmOpen.value = true
}
const confirm = (): void => {
  confirmOpen.value = false
  void disable()
}

// Historia rozmów (ADR-0081): lista archiwum, otwarcie i usunięcie z potwierdzeniem.
const historyOpen = ref(false)
const showHistory = (): void => {
  historyOpen.value = true
}
const open = (id: string): void => {
  historyOpen.value = false
  void openConversation(id)
}
const pendingDelete = ref<string | null>(null)
const deleteOpen = computed({
  get: () => pendingDelete.value !== null,
  set: (v: boolean) => {
    if (!v) pendingDelete.value = null
  },
})
const confirmDelete = (): void => {
  const id = pendingDelete.value
  pendingDelete.value = null
  if (id) void removeConversation(id)
}
const dateFormat = new Intl.DateTimeFormat('pl-PL', { dateStyle: 'short', timeStyle: 'short' })
defineExpose({ newConversation, showHistory, askDisable, disabling })

// Przykładowe pytania pokazują, co asystent umie: wiedza o aplikacji, miejsca i wyszukiwanie w sieci.
const suggestions = [
  {
    icon: 'mdi-book-open-variant',
    label: 'assistant.suggestKnowledgeLabel',
    text: 'assistant.suggestKnowledge',
  },
  { icon: 'mdi-map-marker-outline', label: 'assistant.suggestPlaceLabel', text: 'assistant.suggestPlace' },
  { icon: 'mdi-magnify', label: 'assistant.suggestWebLabel', text: 'assistant.suggestWeb' },
] as const
const ask = (key: string): void => {
  chat.input.value = t(key)
  void send()
}

// Wiersz pytań: strzałki pokazują się tylko, gdy w danym kierunku jest coś schowanego;
// kółko myszy przewija wiersz w poziomie (na komputerze bez gładzika).
const row = ref<HTMLElement | null>(null)
const canPrev = ref(false)
const canNext = ref(false)
const updateArrows = (): void => {
  const el = row.value
  canPrev.value = !!el && el.scrollLeft > 0
  canNext.value = !!el && el.scrollLeft + el.clientWidth < el.scrollWidth - 1
}
// Szerokość wiersza znana dopiero po rozłożeniu strony (i zmienia się z oknem).
const rowObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => updateArrows())
const setRow = (el: unknown): void => {
  const next = el instanceof HTMLElement ? el : null
  if (next === row.value) return
  if (row.value) rowObserver?.unobserve(row.value)
  row.value = next
  if (next) rowObserver?.observe(next)
  updateArrows()
}
onBeforeUnmount(() => rowObserver?.disconnect())
const scrollRow = (dir: -1 | 1): void => {
  const el = row.value
  if (el) el.scrollBy({ left: dir * el.clientWidth * 0.8, behavior: 'smooth' })
}
const onWheel = (e: WheelEvent): void => {
  const el = row.value
  if (!el || Math.abs(e.deltaY) <= Math.abs(e.deltaX) || el.scrollWidth <= el.clientWidth) return
  e.preventDefault()
  el.scrollLeft += e.deltaY
  updateArrows()
}
</script>

<template>
  <div class="assistant-chat">
    <div
      :ref="setScroll"
      class="assistant-chat__scroll"
      role="region"
      tabindex="0"
      :aria-label="t('assistant.messages')"
      :aria-busy="busy"
    >
      <div v-if="!visible.length" class="assistant-chat__empty" data-testid="assistant-empty">
        <q-icon name="mdi-chat-question-outline" size="40" aria-hidden="true" />
        <p class="assistant-chat__empty-title">{{ t('assistant.emptyTitle') }}</p>
        <p class="text-body2 q-mb-none">
          {{ props.emptyHint || (local ? t('assistant.emptyLocal') : t('assistant.emptyOpenRouter')) }}
        </p>
      </div>
      <AssistantMessages v-else :messages="visible" :local="local" />
    </div>
    <div v-if="busy" class="assistant-chat__status" data-testid="assistant-status">
      <q-spinner color="primary" size="20px" aria-hidden="true" />
      <div class="assistant-chat__status-body">
        <span class="assistant-chat__status-title" role="status" aria-live="polite">{{ phaseLabel }}</span>
        <span class="assistant-chat__status-meta">
          {{ phaseEta }} · {{ t('assistant.elapsed', { seconds: elapsed }) }}
        </span>
      </div>
    </div>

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
      {{
        local
          ? chat.error.value.message || t('assistant.errorNoResponse')
          : chat.error.value.message || t('assistant.error')
      }}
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

    <div
      v-if="!visible.length && !busy"
      class="assistant-chat__suggestions"
      role="group"
      :aria-label="t('assistant.suggestionsLabel')"
      data-testid="assistant-suggestions"
    >
      <div
        :ref="setRow"
        class="assistant-chat__suggestions-row"
        data-testid="assistant-suggestions-row"
        @scroll="updateArrows"
        @wheel="onWheel"
      >
        <button
          v-for="item in suggestions"
          :key="item.text"
          type="button"
          class="assistant-chat__suggestion"
          :title="t(item.label)"
          data-testid="assistant-suggestion"
          @click="ask(item.text)"
        >
          <q-icon :name="item.icon" size="18px" aria-hidden="true" />
          <span>{{ t(item.text) }}</span>
        </button>
      </div>
      <q-btn
        v-if="canPrev"
        round
        unelevated
        icon="mdi-chevron-left"
        class="assistant-chat__arrow assistant-chat__arrow--prev"
        :aria-label="t('assistant.suggestionsPrev')"
        data-testid="assistant-suggestions-prev"
        @click="scrollRow(-1)"
      />
      <q-btn
        v-if="canNext"
        round
        unelevated
        icon="mdi-chevron-right"
        class="assistant-chat__arrow assistant-chat__arrow--next"
        :aria-label="t('assistant.suggestionsNext')"
        data-testid="assistant-suggestions-next"
        @click="scrollRow(1)"
      />
    </div>
    <form class="row items-stretch no-wrap q-gutter-x-sm assistant-chat__composer" @submit.prevent="send">
      <q-input
        v-model="chat.input.value"
        class="col"
        outlined
        autogrow
        :label="t('assistant.inputLabel')"
        data-testid="assistant-input"
        @keydown.enter.exact.prevent="send"
      >
        <template #prepend>
          <q-btn
            flat
            round
            icon="mdi-paperclip"
            class="assistant-chat__send"
            :aria-label="t('assistant.attach')"
            data-testid="assistant-attach"
            @click="emit('attach')"
          />
        </template>
      </q-input>
      <q-btn
        unelevated
        color="primary"
        class="assistant-chat__send assistant-chat__submit"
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

    <q-dialog v-model="historyOpen" position="bottom">
      <q-card class="assistant-chat__history" data-testid="assistant-history">
        <q-card-section class="row items-center no-wrap">
          <div class="text-h6 col">{{ t('assistant.history') }}</div>
          <q-btn
            v-close-popup
            flat
            round
            icon="mdi-close"
            class="assistant-chat__dialog-btn"
            :aria-label="t('common.close')"
          />
        </q-card-section>
        <p v-if="!history.length" class="q-px-md q-pb-md q-ma-none" data-testid="assistant-history-empty">
          {{ t('assistant.historyEmpty') }}
        </p>
        <q-list v-else separator>
          <q-item v-for="entry in history" :key="entry.id">
            <q-item-section>
              <button
                type="button"
                class="assistant-chat__history-open"
                data-testid="assistant-history-item"
                @click="open(entry.id)"
              >
                <span class="assistant-chat__history-title">{{
                  entry.title || t('assistant.historyUntitled')
                }}</span>
                <span class="assistant-chat__history-date">{{ dateFormat.format(entry.updatedAt) }}</span>
              </button>
            </q-item-section>
            <q-item-section side>
              <q-btn
                flat
                round
                icon="mdi-delete-outline"
                class="assistant-chat__dialog-btn"
                :aria-label="t('assistant.historyDelete')"
                data-testid="assistant-history-delete"
                @click="pendingDelete = entry.id"
              />
            </q-item-section>
          </q-item>
        </q-list>
      </q-card>
    </q-dialog>

    <q-dialog v-model="deleteOpen">
      <q-card>
        <q-card-section class="text-h6">{{ t('assistant.historyDeleteTitle') }}</q-card-section>
        <q-card-section>{{ t('assistant.historyDeleteConfirm') }}</q-card-section>
        <q-card-actions align="right">
          <q-btn v-close-popup flat no-caps class="assistant-chat__dialog-btn" :label="t('common.cancel')" />
          <q-btn
            color="primary"
            no-caps
            class="assistant-chat__dialog-btn"
            :label="t('assistant.historyDelete')"
            data-testid="assistant-history-delete-confirm"
            @click="confirmDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.assistant-chat {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
}
/* Lista wypełnia wysokość między paskiem a polem pytania; przewija się tylko ona. */
.assistant-chat__scroll {
  flex: 1 1 0;
  min-height: 0;
  overflow-y: auto;
}
/* Na wąskim ekranie dolna nawigacja (lt-md, ok. 56 px) zakrywa dół listy. Dopełnienie z zapasem i pasek
   bezpieczeństwa pozwalają przewinąć ostatnią pozycję, np. „Otwórz stronę”, ponad nawigację (#448). */
@media (max-width: 1023.98px) {
  .assistant-chat__scroll {
    padding-bottom: calc(80px + env(safe-area-inset-bottom));
  }
}
/* Jeden wiersz nad polem pytania; na wąskim ekranie przewija się w poziomie. */
.assistant-chat__suggestions {
  position: relative;
  flex-shrink: 0;
}
.assistant-chat__suggestions-row {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  scrollbar-width: none;
}
.assistant-chat__suggestions-row::-webkit-scrollbar {
  display: none;
}
/* Strzałki nachodzą na krawędź wiersza; tło strony zasłania ucięte pytanie pod nimi. */
.assistant-chat__arrow {
  position: absolute;
  top: 0;
  width: 44px;
  height: 44px;
  background: var(--q-background);
  border: 1px solid var(--q-border);
  color: var(--q-text);
}
.assistant-chat__arrow--prev {
  left: 0;
}
.assistant-chat__arrow--next {
  right: 0;
}
.assistant-chat__suggestion {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--q-border);
  border-radius: 22px;
  background: transparent;
  color: var(--q-text);
  font: inherit;
  font-size: var(--fs-sm);
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 150ms ease-out;
}
.assistant-chat__suggestion:hover {
  background: var(--q-hover);
}
.assistant-chat__suggestion:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .assistant-chat__suggestion {
    transition: none;
  }
}
.assistant-chat__empty {
  display: grid;
  justify-items: center;
  align-content: center;
  min-height: 100%;
  gap: 8px;
  padding: 16px 4px;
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
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border: 1px solid var(--q-border);
  border-radius: 12px;
  background: var(--q-surface);
  color: var(--q-text);
}
.assistant-chat__status-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.assistant-chat__status-title {
  font-size: var(--fs-sm);
  font-weight: 500;
}
.assistant-chat__status-meta {
  font-size: var(--fs-xs);
  color: var(--q-chat-meta);
}
.assistant-chat__action,
.assistant-chat__send,
.assistant-chat__dialog-btn {
  min-height: 44px;
  min-width: 44px;
}
/* Przycisk wysyłania ma wysokość pola pytania (rośnie razem z nim). */
.assistant-chat__submit {
  width: 56px;
  border-radius: 12px;
}
/* Arkusz historii: przewija się sam, gdy rozmów jest dużo. */
.assistant-chat__history {
  width: 100%;
  max-width: 720px;
  max-height: 80vh;
  overflow-y: auto;
  padding-bottom: env(safe-area-inset-bottom);
}
.assistant-chat__history-open {
  display: grid;
  gap: 2px;
  width: 100%;
  min-height: 44px;
  padding: 4px 0;
  border: 0;
  background: transparent;
  color: var(--q-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.assistant-chat__history-open:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
}
.assistant-chat__history-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.assistant-chat__history-date {
  font-size: var(--fs-xs);
  color: var(--q-chat-meta);
}
.assistant-chat__composer {
  flex-shrink: 0;
  padding-bottom: env(safe-area-inset-bottom);
}
</style>
