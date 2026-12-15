<script setup lang="ts">
/**
 * Tryb rozmowy na żywo w tłumaczu (ADR-0099): dwa przyciski mówcy, nagrywanie
 * fragmentu wypowiedzi i dymki z transkrypcją oraz tłumaczeniem.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { QSelect } from 'quasar'
import { TRANSLATOR_LANGUAGES, type TranslatorLangCode } from '@ordynariat/shared'
import { useLiveConversation, type ConversationErrorCode } from './useLiveConversation'

interface LanguageOption {
  label: string
  value: TranslatorLangCode
}

const ERROR_KEYS: Record<ConversationErrorCode, string> = {
  CONSENT: 'consent',
  AUTH: 'auth',
  OFFLINE: 'offline',
  MIC_DENIED: 'micDenied',
  MIC_UNAVAILABLE: 'micUnavailable',
  LIMIT: 'limit',
  UNAVAILABLE: 'unavailable',
  DISABLED: 'disabled',
  EMPTY: 'empty',
  FAILED: 'failed',
}

const { t } = useI18n()
const conversation = useLiveConversation()
const { status, errorCode, utterances, recordingSpeaker, otherLang, consent } = conversation

const isRecording = computed(() => status.value === 'recording')
const isProcessing = computed(() => status.value === 'processing')
const busy = computed(() => isRecording.value || isProcessing.value)
const canSpeak = computed(() => consent.value && !busy.value)

const polishNames = new Intl.DisplayNames(['pl'], { type: 'language' })
const languageOptions: LanguageOption[] = TRANSLATOR_LANGUAGES.filter((code) => code !== 'pl')
  .map((code) => {
    const name = polishNames.of(code) ?? code
    return { label: name.charAt(0).toUpperCase() + name.slice(1), value: code }
  })
  .sort((a, b) => a.label.localeCompare(b.label, 'pl'))
const languageChoices = ref<LanguageOption[]>(languageOptions)

const filterLanguages = (
  needle: string,
  update: (apply: () => void, after?: (select: QSelect) => void) => void,
): void => {
  const query = needle.trim().toLocaleLowerCase('pl')
  update(
    () => {
      languageChoices.value = query
        ? languageOptions.filter((option) => option.label.toLocaleLowerCase('pl').includes(query))
        : languageOptions
    },
    (select) => {
      if (query && (select.options?.length ?? 0) > 0) {
        select.setOptionIndex(-1)
        select.moveOptionSelection(1, true)
      }
    },
  )
}

const otherLanguageLabel = computed(() => {
  const label = languageOptions.find((option) => option.value === otherLang.value)?.label ?? otherLang.value
  return label.charAt(0).toLocaleLowerCase('pl') + label.slice(1)
})

const recordingMessage = computed(() =>
  recordingSpeaker.value === 'other'
    ? t('translator.conversation.recordingOther', { language: otherLanguageLabel.value })
    : t('translator.conversation.recordingPl'),
)

const errorMessage = computed(() =>
  errorCode.value ? t(`translator.conversation.errors.${ERROR_KEYS[errorCode.value]}`) : '',
)

const onConsentToggle = (value: boolean): void => {
  if (value) conversation.acceptConsent()
  else conversation.revokeConsent()
}
</script>

<template>
  <q-card bordered flat class="q-mb-md" data-testid="translator-conversation-card">
    <q-card-section>
      <div class="text-h6">{{ t('translator.conversation.title') }}</div>
      <p class="text-body2 q-mt-sm q-mb-none">{{ t('translator.conversation.hint') }}</p>

      <q-select
        v-model="otherLang"
        outlined
        emit-value
        map-options
        use-input
        fill-input
        hide-selected
        input-debounce="0"
        class="utd-conversation-touch q-mt-md"
        :options="languageChoices"
        :label="t('translator.conversation.otherLang')"
        :disable="busy"
        data-testid="translator-conversation-lang"
        @filter="filterLanguages"
      />

      <p class="text-body2 q-mt-sm q-mb-xs" data-testid="translator-conversation-notice">
        {{ t('translator.conversation.consentNotice') }}
      </p>
      <q-checkbox
        :model-value="consent"
        class="utd-conversation-touch"
        :label="t('translator.conversation.consentLabel')"
        :disable="busy"
        data-testid="translator-conversation-consent"
        @update:model-value="onConsentToggle"
      />

      <q-banner
        v-if="status === 'offline'"
        class="bg-warning text-dark q-mt-sm"
        role="status"
        data-testid="translator-conversation-offline"
      >
        {{ t('translator.conversation.offline') }}
      </q-banner>
      <q-banner
        v-else-if="status === 'error'"
        class="bg-negative text-white q-mt-sm"
        role="alert"
        data-testid="translator-conversation-error"
      >
        {{ errorMessage }}
      </q-banner>

      <div v-if="isRecording" class="q-mt-md" data-testid="translator-conversation-recording">
        <div class="row items-center no-wrap q-gutter-sm q-mb-sm">
          <q-spinner color="primary" size="24px" aria-hidden="true" />
          <span class="text-body1" role="status" aria-live="polite">{{ recordingMessage }}</span>
        </div>
        <p class="text-caption q-mb-sm">{{ t('translator.conversation.recordingHint') }}</p>
        <q-btn
          color="primary"
          unelevated
          no-caps
          icon="mdi-stop"
          class="full-width"
          style="min-height: 64px; min-width: 64px"
          :label="t('translator.conversation.stop')"
          data-testid="translator-conversation-stop"
          @click="conversation.stopRecording()"
        />
      </div>

      <div
        v-else-if="isProcessing"
        class="row items-center no-wrap q-gutter-sm q-mt-md"
        data-testid="translator-conversation-processing"
      >
        <q-spinner color="primary" size="24px" aria-hidden="true" />
        <span class="text-body1" role="status" aria-live="polite">
          {{ t('translator.conversation.processing') }}
        </span>
      </div>

      <div v-else class="row q-col-gutter-sm q-mt-sm">
        <div class="col-12 col-sm-6">
          <q-btn
            color="primary"
            unelevated
            no-caps
            icon="mdi-microphone"
            class="full-width"
            style="min-height: 64px; min-width: 64px"
            :label="t('translator.conversation.speakPl')"
            :disable="!canSpeak"
            data-testid="translator-conversation-speak-pl"
            @click="conversation.startRecording('pl')"
          />
        </div>
        <div class="col-12 col-sm-6">
          <q-btn
            color="primary"
            outline
            no-caps
            icon="mdi-microphone"
            class="full-width"
            style="min-height: 64px; min-width: 64px"
            :label="t('translator.conversation.speakOther', { language: otherLanguageLabel })"
            :disable="!canSpeak"
            data-testid="translator-conversation-speak-other"
            @click="conversation.startRecording('other')"
          />
        </div>
      </div>

      <p
        v-if="!consent && !busy"
        class="text-caption q-mt-sm q-mb-none"
        data-testid="translator-conversation-consent-hint"
      >
        {{ t('translator.conversation.consentHint') }}
      </p>

      <div
        v-if="utterances.length > 0"
        class="utd-conversation-log q-mt-md"
        role="log"
        aria-live="polite"
        data-testid="translator-conversation-log"
      >
        <div
          v-for="utterance in utterances"
          :key="utterance.id"
          class="utd-conversation-bubble"
          :class="
            utterance.speaker === 'pl' ? 'utd-conversation-bubble--pl' : 'utd-conversation-bubble--other'
          "
          :data-testid="`translator-conversation-bubble-${utterance.speaker}`"
        >
          <div class="utd-conversation-speaker">
            {{
              utterance.speaker === 'pl'
                ? t('translator.conversation.you')
                : t('translator.conversation.other')
            }}
          </div>
          <div class="utd-conversation-translation">{{ utterance.translatedText }}</div>
          <div class="utd-conversation-source">{{ utterance.sourceText }}</div>
        </div>
      </div>
      <p v-else-if="!busy" class="text-caption q-mt-md q-mb-none" data-testid="translator-conversation-empty">
        {{ t('translator.conversation.empty') }}
      </p>

      <q-btn
        v-if="utterances.length > 0 && !busy"
        flat
        no-caps
        class="utd-conversation-touch q-mt-sm"
        icon="mdi-delete-outline"
        :label="t('translator.conversation.clear')"
        data-testid="translator-conversation-clear"
        @click="conversation.clear()"
      />
    </q-card-section>
  </q-card>
</template>

<style scoped>
.utd-conversation-touch {
  min-height: 44px;
  min-width: 44px;
}
.utd-conversation-log {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: min(55vh, 460px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.utd-conversation-bubble {
  max-width: 88%;
  padding: 10px 14px;
  border-radius: 14px;
  overflow-wrap: anywhere;
}
.utd-conversation-bubble--pl {
  align-self: flex-end;
  background: var(--q-chat-bubble-out);
  color: var(--q-chat-bubble-out-text);
}
.utd-conversation-bubble--other {
  align-self: flex-start;
  background: var(--q-chat-bubble-in);
  color: var(--q-chat-bubble-in-text);
}
.utd-conversation-speaker {
  font-size: var(--fs-xs);
  opacity: 0.8;
  margin-bottom: 2px;
}
.utd-conversation-translation {
  font-size: var(--fs-md);
  font-weight: 500;
  white-space: pre-wrap;
}
.utd-conversation-source {
  font-size: var(--fs-sm);
  opacity: 0.85;
  white-space: pre-wrap;
  margin-top: 4px;
}
</style>
