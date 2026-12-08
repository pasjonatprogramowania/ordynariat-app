<script setup lang="ts">
/**
 * Asystent AI (ADR-0064, issue #358). Domyślnie model w telefonie (wspólny Qwen3 weryfikatora),
 * opcjonalnie OpenRouter z kluczem użytkownika po zgodzie.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { VERIFIER_MODEL_ID, openRouterReady, type AssistantSettings } from '@ordynariat/shared'
import AssistantChat from '@/features/assistant/AssistantChat.vue'
import AssistantConsentCard from '@/features/assistant/AssistantConsentCard.vue'
import AssistantDocuments from '@/features/assistant/AssistantDocuments.vue'
import AssistantLocalCard from '@/features/assistant/AssistantLocalCard.vue'
import { createOpenRouterProvider } from '@/features/assistant/provider'
import { loadAssistantSettings, saveAssistantSettings } from '@/features/assistant/settings'
import { useLocalAssistantModel } from '@/features/assistant/useLocalAssistantModel'

const { t } = useI18n()
const settings = ref<AssistantSettings>(loadAssistantSettings())
const remote = computed(() => openRouterReady(settings.value))
const remoteProvider = computed(() => createOpenRouterProvider(settings.value.apiKey))
const showConsent = ref(false)
const local = useLocalAssistantModel()

onMounted(() => {
  if (!remote.value) local.check()
})

const update = (next: AssistantSettings): void => {
  saveAssistantSettings(next)
  settings.value = loadAssistantSettings()
  showConsent.value = false
  // Jeden duży model w pamięci (ADR-0064 pkt 2): OpenRouter nie potrzebuje modelu w telefonie.
  if (remote.value) local.release()
}
const disable = (): void => {
  update({ ...settings.value, mode: 'local', apiKey: '' })
  local.check()
}
</script>

<template>
  <div class="q-pa-md">
    <div class="q-mx-auto column q-gutter-y-md" style="max-width: 720px">
      <AssistantDocuments />
      <AssistantChat
        v-if="remote"
        :key="`${settings.apiKey}:${settings.model}`"
        :provider="remoteProvider"
        :model="settings.model"
        @disable="disable"
      />
      <AssistantConsentCard v-else-if="showConsent" @enable="update" @back="showConsent = false" />
      <template v-else>
        <AssistantChat
          v-if="local.status.value === 'ready'"
          key="local"
          local
          :provider="local.provider"
          :model="VERIFIER_MODEL_ID"
        />
        <AssistantLocalCard
          v-else
          :status="local.status.value"
          :progress="local.progress.value"
          :error="local.error.value"
          @download="local.download()"
        />
        <q-btn
          flat
          no-caps
          icon="mdi-cloud-outline"
          class="assistant-view__switch"
          :label="t('assistant.useOpenRouter')"
          data-testid="assistant-use-openrouter"
          @click="showConsent = true"
        />
      </template>
    </div>
  </div>
</template>

<style scoped>
.assistant-view__switch {
  min-height: 44px;
  align-self: center;
}
</style>
