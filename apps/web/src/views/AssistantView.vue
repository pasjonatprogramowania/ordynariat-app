<script setup lang="ts">
/**
 * Asystent AI (ADR-0064, issue #358). Ta wersja: OpenRouter z kluczem użytkownika po zgodzie.
 * Model lokalny w przeglądarce dochodzi w kolejnej części wdrożenia (pkt 7.3).
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { openRouterReady, type AssistantSettings } from '@ordynariat/shared'
import AssistantChat from '@/features/assistant/AssistantChat.vue'
import AssistantConsentCard from '@/features/assistant/AssistantConsentCard.vue'
import { loadAssistantSettings, saveAssistantSettings } from '@/features/assistant/settings'

const { t } = useI18n()
const settings = ref<AssistantSettings>(loadAssistantSettings())
const ready = computed(() => openRouterReady(settings.value))

const update = (next: AssistantSettings): void => {
  saveAssistantSettings(next)
  settings.value = loadAssistantSettings()
}
const disable = (): void => update({ ...settings.value, mode: 'local', apiKey: '' })
</script>

<template>
  <div class="q-pa-md">
    <div class="q-mx-auto" style="max-width: 720px">
      <AssistantChat
        v-if="ready"
        :key="`${settings.apiKey}:${settings.model}`"
        :api-key="settings.apiKey"
        :model="settings.model"
        @disable="disable"
      />
      <template v-else>
        <p class="text-body1 q-mb-md" data-testid="assistant-local-pending">
          {{ t('assistant.localPending') }}
        </p>
        <AssistantConsentCard @enable="update" />
      </template>
    </div>
  </div>
</template>
