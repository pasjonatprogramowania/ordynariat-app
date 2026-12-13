<script setup lang="ts">
/**
 * Włączenie OpenRoutera (ADR-0064 pkt 2): ostrzeżenie, klucz użytkownika, model i zgoda.
 * Klucz zostaje w urządzeniu; komponent tylko emituje gotowe ustawienia.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  ASSISTANT_CONSENT_VERSION,
  DEFAULT_OPENROUTER_MODEL,
  type AssistantSettings,
} from '@ordynariat/shared'

const emit = defineEmits<{ enable: [settings: Omit<AssistantSettings, 'localModel'>]; back: [] }>()
const { t } = useI18n()

const apiKey = ref('')
const model = ref(DEFAULT_OPENROUTER_MODEL)
const consent = ref(false)
const showKey = ref(false)
const canEnable = computed(() => consent.value && apiKey.value.trim().length > 0)
const keyToggleLabel = computed(() => (showKey.value ? t('assistant.hideKey') : t('assistant.showKey')))

const enable = (): void => {
  if (!canEnable.value) return
  emit('enable', {
    mode: 'openrouter',
    apiKey: apiKey.value.trim(),
    model: model.value.trim() || DEFAULT_OPENROUTER_MODEL,
    consentVersion: ASSISTANT_CONSENT_VERSION,
  })
}
</script>

<template>
  <q-card flat bordered data-testid="assistant-consent">
    <q-card-section>
      <p class="text-subtitle1 q-mb-sm">{{ t('assistant.openRouterTitle') }}</p>
      <p class="text-body2 q-mb-md" data-testid="assistant-consent-warning">
        {{ t('assistant.consentWarning') }}
      </p>
      <q-input
        v-model="apiKey"
        outlined
        :type="showKey ? 'text' : 'password'"
        autocomplete="off"
        :label="t('assistant.apiKey')"
        :hint="t('assistant.apiKeyHint')"
        class="q-mb-md"
        data-testid="assistant-api-key"
      >
        <template #append>
          <q-btn
            flat
            round
            class="assistant-consent__eye"
            icon="mdi-eye-outline"
            :aria-label="keyToggleLabel"
            data-testid="assistant-api-key-toggle"
            @click="showKey = !showKey"
          />
        </template>
      </q-input>
      <q-input
        v-model="model"
        outlined
        autocomplete="off"
        :label="t('assistant.model')"
        class="q-mb-md"
        data-testid="assistant-model"
      />
      <q-checkbox
        v-model="consent"
        :label="t('assistant.consentLabel')"
        class="q-mb-md assistant-consent__check"
        data-testid="assistant-consent-check"
      />
      <p v-if="!canEnable" class="text-caption q-mt-none q-mb-md" data-testid="assistant-consent-hint">
        {{ t('assistant.enableHint') }}
      </p>
      <q-btn
        color="primary"
        no-caps
        unelevated
        class="full-width assistant-consent__btn"
        :label="t('assistant.enable')"
        :disable="!canEnable"
        data-testid="assistant-enable"
        @click="enable"
      />
      <q-btn
        flat
        no-caps
        class="full-width q-mt-sm assistant-consent__btn"
        :label="t('assistant.backToLocal')"
        data-testid="assistant-consent-back"
        @click="emit('back')"
      />
    </q-card-section>
  </q-card>
</template>

<style scoped>
.assistant-consent__check,
.assistant-consent__btn,
.assistant-consent__eye {
  min-height: 44px;
  min-width: 44px;
}
</style>
