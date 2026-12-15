<script setup lang="ts">
/**
 * Asystent AI (ADR-0064, ADR-0080, ADR-0081, ADR-0082, issue #358, #481).
 * Domyślnie model w telefonie (wspólny Qwen3 weryfikatora lub inne warianty), opcjonalnie Cloudflare Workers AI
 * lub OpenRouter z kluczem użytkownika — zawsze po jawnej zgodzie. Widok wypełnia ekran od paska do stopki.
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { getActivePinia } from 'pinia'
import { useI18n } from 'vue-i18n'
import {
  CLOUDFLARE_CONSENT_VERSION,
  CLOUDFLARE_DEFAULT_MODELS,
  DEFAULT_ASSISTANT_LOCAL_MODEL,
  assistantLocalModel,
  cloudflareAssistantReady,
  decideAssistantFallback,
  fallbackAssistantModelKey,
  openRouterReady,
  type AssistantLocalModelKey,
  type AssistantSettings,
  type CloudflareAiStatus,
} from '@ordynariat/shared'
import { useDeviceCapabilities } from '@/composables/useDeviceCapabilities'
import AssistantChat from '@/features/assistant/AssistantChat.vue'
import AssistantCloudflareConsentCard from '@/features/assistant/AssistantCloudflareConsentCard.vue'
import AssistantConsentCard from '@/features/assistant/AssistantConsentCard.vue'
import AssistantDocuments from '@/features/assistant/AssistantDocuments.vue'
import AssistantLocalCard from '@/features/assistant/AssistantLocalCard.vue'
import AssistantModelMenu, { type ModelChoice } from '@/features/assistant/AssistantModelMenu.vue'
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
const local = useLocalAssistantModel({
  model: () => settings.value.localModel,
  onOomFallback: () => {
    const safe = fallbackAssistantModelKey(settings.value.localModel)
    if (settings.value.localModel !== safe) {
      update({ ...settings.value, localModel: safe })
    } else if (settings.value.localModel !== DEFAULT_ASSISTANT_LOCAL_MODEL) {
      update({ ...settings.value, localModel: DEFAULT_ASSISTANT_LOCAL_MODEL })
    }
    local.release()
    local.check()
  },
})
const { capabilities, assess: assessLocalCompat } = useDeviceCapabilities()
const currentLocalSpec = computed(() => assistantLocalModel(settings.value.localModel))
const localCompatibility = computed(() => assessLocalCompat(currentLocalSpec.value))
const confirmRemove = ref(false)
const chatRef = ref<InstanceType<typeof AssistantChat> | null>(null)
const docsRef = ref<InstanceType<typeof AssistantDocuments> | null>(null)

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

// ADR-0099: lokalny model za słaby/niedostępny → chmura, gdy włączona; inaczej komunikat w UI.
const fallbackDecision = computed(() =>
  decideAssistantFallback({
    model: currentLocalSpec.value,
    device: capabilities.value,
    cloudflareEnabled: cloudflareStatus.value?.enabled === true,
    isAuthenticated: Boolean(session?.isAuthenticated),
    isOnline: isOnline.value,
  }),
)
const showCloudFallback = computed(
  () =>
    settings.value.mode === 'local' &&
    !remote.value &&
    !showConsent.value &&
    !showCloudflareConsent.value &&
    fallbackDecision.value.provider === 'cloudflare',
)
const cloudFallbackNoticeKey = computed(() => {
  if (settings.value.mode !== 'local' || remote.value || showConsent.value) return ''
  // Status chmury ładuje się asynchronicznie — bez tego baner migałby „wyłączone u administratora”.
  if (session?.isAuthenticated && isOnline.value && cloudflareStatus.value === null) return ''
  const notice = fallbackDecision.value.notice
  if (notice === 'cloudflare-disabled') return 'assistant.cloudFallbackDisabled'
  if (notice === 'cloudflare-offline') return 'assistant.cloudFallbackOffline'
  if (notice === 'cloudflare-login') return 'assistant.cloudFallbackLogin'
  return ''
})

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
  if (!remote.value && !cloudflareActive.value && !showCloudFallback.value) local.check()
  void refreshCloudflareStatus()
})

watch(showCloudFallback, (active) => {
  if (active) local.release()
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
  if (remote.value || cloudflareActive.value || showCloudFallback.value) local.release()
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
/** OpenRouter i Cloudflare wymagają zgody; powrót do telefonu czyści rozmowę zdalną po potwierdzeniu. */
const selectModel = (choice: ModelChoice): void => {
  if (choice === 'openrouter') {
    showCloudflareConsent.value = false
    showConsent.value = true
    return
  }
  if (choice === 'cloudflare') {
    showConsent.value = false
    showCloudflareConsent.value = true
    return
  }
  const changed = choice !== settings.value.localModel
  if (changed) update({ ...settings.value, localModel: choice })
  if (remote.value || cloudflareActive.value) {
    chatRef.value?.askDisable()
    return
  }
  if (settings.value.mode === 'cloudflare') {
    update({ ...settings.value, mode: 'local', cloudflareConsentVersion: '' })
    local.check()
    return
  }
  if (changed) {
    // Jeden model w pamięci (ADR-0083): poprzedni znika, wybrany wstaje przy pierwszym pytaniu.
    if (local.oomFallbackNotice) local.oomFallbackNotice.value = false
    local.release()
    local.check()
  }
  showConsent.value = false
  showCloudflareConsent.value = false
}

const modelLabels: Record<AssistantLocalModelKey, string> = {
  small: 'assistant.localModelSmall',
  standard: 'assistant.localModelStandard',
  medium: 'assistant.localModelMedium',
  mediumPlus: 'assistant.localModelMediumPlus',
  large: 'assistant.localModelLarge',
  largePlus: 'assistant.localModelLargePlus',
}
const currentModelName = computed(() => t(modelLabels[settings.value.localModel]))
const currentMenuChoice = computed<ModelChoice>(() => {
  if (remote.value || showConsent.value) return 'openrouter'
  if (cloudflareActive.value || showCloudflareConsent.value) return 'cloudflare'
  return settings.value.localModel
})
const chatOpen = computed(
  () =>
    remote.value ||
    cloudflareActive.value ||
    (!showConsent.value && !showCloudflareConsent.value && local.status.value === 'ready'),
)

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
  <div class="assistant-page">
    <div class="assistant-page__inner">
      <div class="assistant-page__toolbar" data-testid="assistant-toolbar">
        <!-- Telefon: akcje w menu ☰; komputer: przyciski obok siebie. -->
        <q-btn
          flat
          round
          icon="mdi-menu"
          class="xs assistant-page__btn"
          :aria-label="t('assistant.actionsMenu')"
          data-testid="assistant-menu"
        >
          <q-menu anchor="bottom left" self="top left">
            <q-list>
              <q-item
                v-if="chatOpen"
                v-close-popup
                clickable
                class="assistant-page__menu-item"
                :disable="chatRef?.disabling"
                data-testid="assistant-menu-new"
                @click="chatRef?.newConversation()"
              >
                <q-item-section avatar><q-icon name="mdi-plus" aria-hidden="true" /></q-item-section>
                <q-item-section>{{ t('assistant.newConversation') }}</q-item-section>
              </q-item>
              <q-item
                v-if="chatOpen"
                v-close-popup
                clickable
                class="assistant-page__menu-item"
                data-testid="assistant-menu-history"
                @click="chatRef?.showHistory()"
              >
                <q-item-section avatar><q-icon name="mdi-history" aria-hidden="true" /></q-item-section>
                <q-item-section>{{ t('assistant.history') }}</q-item-section>
              </q-item>
              <q-item
                v-close-popup
                clickable
                class="assistant-page__menu-item"
                data-testid="assistant-menu-docs"
                @click="docsRef?.show()"
              >
                <q-item-section avatar>
                  <q-icon name="mdi-file-document-outline" aria-hidden="true" />
                </q-item-section>
                <q-item-section>{{ t('assistant.documentsTitle') }}</q-item-section>
                <q-item-section side>{{ docsRef?.count ?? 0 }}</q-item-section>
              </q-item>
            </q-list>
          </q-menu>
        </q-btn>
        <div class="gt-xs assistant-page__actions">
          <q-btn
            v-if="chatOpen"
            flat
            no-caps
            no-wrap
            icon="mdi-plus"
            class="assistant-page__btn"
            :label="t('assistant.newConversation')"
            :disable="chatRef?.disabling"
            data-testid="assistant-new"
            @click="chatRef?.newConversation()"
          />
          <q-btn
            v-if="chatOpen"
            flat
            no-caps
            no-wrap
            icon="mdi-history"
            class="assistant-page__btn"
            :label="t('assistant.history')"
            data-testid="assistant-history-open"
            @click="chatRef?.showHistory()"
          />
          <AssistantDocuments ref="docsRef" />
        </div>
        <q-space />
        <AssistantModelMenu
          :current="currentMenuChoice"
          :disable="chatRef?.disabling || local.status.value === 'downloading'"
          :can-remove="
            !remote &&
            !showConsent &&
            !cloudflareActive &&
            !showCloudflareConsent &&
            local.status.value === 'ready'
          "
          :show-cloudflare="Boolean(cloudflareAvailable || session?.isAuthenticated)"
          @select="selectModel"
          @remove="confirmRemove = true"
        />
      </div>

      <AssistantChat
        v-if="remote"
        ref="chatRef"
        :key="`openrouter:${settings.apiKey}:${settings.model}`"
        :provider="remoteProvider"
        :model="settings.model"
        @disable="disable"
        @attach="docsRef?.pick()"
      />
      <AssistantChat
        v-else-if="cloudflareActive"
        ref="chatRef"
        :key="`cloudflare:${cloudflareStatus?.chatModel || CLOUDFLARE_DEFAULT_MODELS.chat}`"
        :provider="cloudflareProvider"
        :model="cloudflareStatus?.chatModel || CLOUDFLARE_DEFAULT_MODELS.chat"
        :empty-hint="t('assistant.emptyCloudflare')"
        @disable="disable"
        @attach="docsRef?.pick()"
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
      <AssistantConsentCard
        v-else-if="showConsent"
        @enable="(next) => update({ ...settings, ...next })"
        @back="showConsent = false"
      />
      <template v-else-if="showCloudFallback">
        <q-banner
          dense
          rounded
          class="bg-warning text-dark"
          role="status"
          data-testid="assistant-cloud-fallback-banner"
        >
          {{ t('assistant.cloudFallbackBanner') }}
        </q-banner>
        <AssistantChat
          ref="chatRef"
          key="cloudflare-fallback"
          :provider="cloudflareProvider"
          :model="cloudflareStatus?.chatModel || CLOUDFLARE_DEFAULT_MODELS.chat"
          :empty-hint="t('assistant.emptyCloudflareFallback')"
          @disable="disable"
          @attach="docsRef?.pick()"
          @switch-local="switchToLocalFromCloudflare"
          @switch-open-router="switchToOpenRouterFromCloudflare"
        />
      </template>
      <template v-else>
        <q-banner
          v-if="cloudFallbackNoticeKey"
          dense
          rounded
          class="bg-warning text-dark"
          role="status"
          data-testid="assistant-cloud-fallback-notice"
        >
          {{ t(cloudFallbackNoticeKey) }}
        </q-banner>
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
        <q-banner
          v-if="local.oomFallbackNotice?.value"
          dense
          rounded
          class="bg-warning text-dark"
          role="status"
          data-testid="assistant-oom-fallback-banner"
        >
          {{ t('assistant.localOomFallbackNotice') }}
        </q-banner>
        <q-banner
          v-else-if="local.status.value === 'ready' && localCompatibility.level !== 'ok'"
          dense
          rounded
          class="bg-warning text-dark"
          role="status"
          data-testid="assistant-model-warning"
        >
          {{
            t('assistant.localCompatibilityWarning', {
              ram: (currentLocalSpec.estimatedRamMb / 1000).toFixed(1).replace('.', ','),
              backend: currentLocalSpec.recommendedBackend === 'webgpu' ? 'WebGPU' : 'WASM',
              license: currentLocalSpec.license,
            })
          }}
        </q-banner>
        <AssistantChat
          v-if="local.status.value === 'ready'"
          ref="chatRef"
          key="local"
          local
          :provider="local.provider"
          :model="assistantLocalModel(settings.localModel).repo"
          :phase="local.phase?.value"
          :phase-tool-name="local.phaseToolName?.value"
          :local-model-key="settings.localModel"
          @attach="docsRef?.pick()"
        />
        <AssistantLocalCard
          v-else
          :status="local.status.value"
          :error="local.error.value"
          :size-mb="assistantLocalModel(settings.localModel).sizeMb"
          :model-key="settings.localModel"
          @download="local.download()"
        />
      </template>

      <q-dialog v-model="confirmRemove">
        <q-card class="assistant-page__dialog" data-testid="assistant-remove-dialog">
          <q-card-section>
            <p class="text-subtitle1 q-mb-sm">{{ t('assistant.removeModelTitle') }}</p>
            <p class="text-body2 q-mb-none">
              {{ t('assistant.removeModelConfirm', { name: currentModelName }) }}
            </p>
          </q-card-section>
          <q-card-actions align="right">
            <q-btn v-close-popup flat no-caps class="assistant-page__btn" :label="t('common.cancel')" />
            <q-btn
              v-close-popup
              unelevated
              no-caps
              color="negative"
              class="assistant-page__btn"
              :label="t('assistant.removeModelAction')"
              data-testid="assistant-remove-confirm"
              @click="local.remove()"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>
    </div>
  </div>
</template>

<style scoped>
.assistant-page {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
  padding: 12px 16px 8px;
}
.assistant-page__inner {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 720px;
  min-height: 0;
  margin: 0 auto;
  /* Karty zgody i pobrania modelu mogą być wyższe niż ekran; rozmowa wypełnia go dokładnie. */
  overflow-y: auto;
  overflow-x: hidden;
}
.assistant-page__toolbar {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.assistant-page__btn {
  min-height: 44px;
  min-width: 44px;
  border-radius: 12px;
}
.assistant-page__actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.assistant-page__menu-item {
  min-height: 48px;
}
</style>
