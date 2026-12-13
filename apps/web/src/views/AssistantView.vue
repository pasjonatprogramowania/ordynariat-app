<script setup lang="ts">
/**
 * Asystent AI (ADR-0064, ADR-0080, issue #358, #481).
 * Domyślnie model w telefonie (wspólny Qwen3 weryfikatora), opcjonalnie Cloudflare Workers AI
 * lub OpenRouter z kluczem użytkownika — zawsze po jawnej zgodzie.
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { getActivePinia } from 'pinia'
import { useI18n } from 'vue-i18n'
import {
  CLOUDFLARE_CONSENT_VERSION,
  CLOUDFLARE_DEFAULT_MODELS,
  VERIFIER_MODEL_ID,
  cloudflareAssistantReady,
  openRouterReady,
  type AssistantSettings,
  type CloudflareAiStatus,
} from '@ordynariat/shared'
import AssistantChat from '@/features/assistant/AssistantChat.vue'
import AssistantCloudflareConsentCard from '@/features/assistant/AssistantCloudflareConsentCard.vue'
import AssistantConsentCard from '@/features/assistant/AssistantConsentCard.vue'
import AssistantDocuments from '@/features/assistant/AssistantDocuments.vue'
import AssistantLocalCard from '@/features/assistant/AssistantLocalCard.vue'
import { createCloudflareProvider } from '@/features/assistant/cloudflareProvider'
import { createOpenRouterProvider } from '@/features/assistant/provider'
import { loadAssistantSettings, saveAssistantSettings } from '@/features/assistant/settings'
import { useLocalAssistantModel } from '@/features/assistant/useLocalAssistantModel'
import { sessionClient, useSessionStore } from '@/stores/session'

const { t } = useI18n()
const session = getActivePinia() ? useSessionStore() : null
const settings = ref<AssistantSettings>(loadAssistantSettings())
const isOnline = ref(typeof navigator === 'undefined' ? true : navigator.onLine !== false)
const cloudflareStatus = ref<CloudflareAiStatus | null>(null)
const showConsent = ref(false)
const showCloudflareConsent = ref(false)
const local = useLocalAssistantModel()

const remote = computed(() => openRouterReady(settings.value))
const remoteProvider = computed(() => createOpenRouterProvider(settings.value.apiKey))

const cloudflareAvailable = computed(
  () => Boolean(session?.isAuthenticated) && isOnline.value && cloudflareStatus.value?.enabled === true,
)
const cloudflareActive = computed(() =>
  cloudflareAssistantReady(settings.value, {
    isAuthenticated: Boolean(session?.isAuthenticated),
    isOnline: isOnline.value,
    serverAvailable: cloudflareStatus.value?.enabled === true,
    expectedConsentVersion: CLOUDFLARE_CONSENT_VERSION,
  }),
)

let cfRepoPromise: Promise<
  InstanceType<(typeof import('@ordynariat/api-client'))['CloudflareAiRepository']>
> | null = null
const getCloudflareRepo = () => {
  cfRepoPromise ??= import('@ordynariat/api-client').then((m) => new m.CloudflareAiRepository(sessionClient))
  return cfRepoPromise
}

const cloudflareProvider = computed(() =>
  createCloudflareProvider({
    client: {
      chat: async (input, signal) => (await getCloudflareRepo()).chat(input, signal),
    },
    isOnline: () => isOnline.value,
  }),
)

const refreshCloudflareStatus = async (): Promise<void> => {
  if (!session?.isAuthenticated || !isOnline.value) {
    cloudflareStatus.value = null
    return
  }
  const repo = await getCloudflareRepo()
  const res = await repo.getStatus()
  cloudflareStatus.value = res.ok ? res.data : null
}

const syncOnline = (): void => {
  isOnline.value = typeof navigator === 'undefined' ? true : navigator.onLine !== false
  if (isOnline.value) void refreshCloudflareStatus()
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('online', syncOnline)
    window.addEventListener('offline', syncOnline)
  }
  if (!remote.value && !cloudflareActive.value) local.check()
  void refreshCloudflareStatus()
})

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('online', syncOnline)
    window.removeEventListener('offline', syncOnline)
  }
})

const update = (next: AssistantSettings): void => {
  saveAssistantSettings(next)
  settings.value = loadAssistantSettings()
  showConsent.value = false
  showCloudflareConsent.value = false
  // Jeden duży model w pamięci (ADR-0064 pkt 2): tryb chmurowy nie potrzebuje modelu w telefonie.
  if (remote.value || cloudflareActive.value) local.release()
}

const enableCloudflare = (): void => {
  update({
    ...settings.value,
    mode: 'cloudflare',
    cloudflareConsentVersion: CLOUDFLARE_CONSENT_VERSION,
  })
}

const disable = (): void => {
  update({ ...settings.value, mode: 'local', apiKey: '', cloudflareConsentVersion: '' })
  local.check()
}

const switchToLocalFromCloudflare = (): void => {
  update({ ...settings.value, mode: 'local' })
  local.check()
}

const switchToOpenRouterFromCloudflare = (): void => {
  update({ ...settings.value, mode: 'local' })
  showConsent.value = true
}
</script>

<template>
  <div class="q-pa-md">
    <div class="q-mx-auto column q-gutter-y-md" style="max-width: 720px">
      <AssistantDocuments />
      <AssistantChat
        v-if="remote"
        :key="`openrouter:${settings.apiKey}:${settings.model}`"
        :provider="remoteProvider"
        :model="settings.model"
        @disable="disable"
      />
      <AssistantChat
        v-else-if="cloudflareActive"
        :key="`cloudflare:${cloudflareStatus?.chatModel || CLOUDFLARE_DEFAULT_MODELS.chat}`"
        :provider="cloudflareProvider"
        :model="cloudflareStatus?.chatModel || CLOUDFLARE_DEFAULT_MODELS.chat"
        :provider-label="t('assistant.modeCloudflare')"
        :empty-hint="t('assistant.emptyCloudflare')"
        @disable="disable"
        @switch-local="switchToLocalFromCloudflare"
        @switch-open-router="switchToOpenRouterFromCloudflare"
      />
      <AssistantCloudflareConsentCard
        v-else-if="showCloudflareConsent"
        :is-authenticated="Boolean(session?.isAuthenticated)"
        :is-online="isOnline"
        :server-configured="cloudflareStatus?.enabled === true"
        @enable="enableCloudflare"
        @back="showCloudflareConsent = false"
      />
      <AssistantConsentCard v-else-if="showConsent" @enable="update" @back="showConsent = false" />
      <template v-else>
        <q-banner
          v-if="settings.mode === 'cloudflare' && !cloudflareActive"
          dense
          rounded
          class="bg-warning text-dark"
          data-testid="assistant-cf-fallback-banner"
        >
          {{
            !isOnline
              ? t('assistant.cloudflareOffline')
              : !session?.isAuthenticated
                ? t('assistant.cloudflareNeedLogin')
                : settings.cloudflareConsentVersion !== CLOUDFLARE_CONSENT_VERSION
                  ? t('assistant.cloudflareConsentNeeded')
                  : t('assistant.cloudflareNotConfigured')
          }}
        </q-banner>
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
          :error="local.error.value"
          @download="local.download()"
        />
        <div class="row justify-center q-gutter-sm">
          <q-btn
            v-if="cloudflareAvailable || session?.isAuthenticated"
            flat
            no-caps
            icon="mdi-cloud-outline"
            class="assistant-view__switch"
            :label="t('assistant.useCloudflare')"
            data-testid="assistant-use-cloudflare"
            @click="showCloudflareConsent = true"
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
        </div>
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
