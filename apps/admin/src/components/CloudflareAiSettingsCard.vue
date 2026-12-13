<script setup lang="ts">
/**
 * Konfiguracja Cloudflare Workers AI w panelu administratora (ADR-0080, #482).
 * Widoczna wyłącznie dla ról `admin` / `superadmin`. Surowy klucz API nigdy nie wraca z serwera.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { CLOUDFLARE_DEFAULT_MODELS, type CloudflareAdminConfig } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'

const { t } = useI18n()

const loading = ref(false)
const saving = ref(false)
const error = ref('')
const confirmClearOpen = ref(false)
const showToken = ref(false)

const config = ref<CloudflareAdminConfig | null>(null)
const enabled = ref(false)
const accountId = ref('')
const apiToken = ref('')
const chatModel = ref<string>(CLOUDFLARE_DEFAULT_MODELS.chat)
const chatFallbackModel = ref<string>(CLOUDFLARE_DEFAULT_MODELS.chatFallback)
const sttModel = ref<string>(CLOUDFLARE_DEFAULT_MODELS.stt)
const ocrModel = ref<string>(CLOUDFLARE_DEFAULT_MODELS.ocr)

const applyConfig = (data: CloudflareAdminConfig): void => {
  config.value = data
  enabled.value = data.enabled
  accountId.value = data.accountId
  chatModel.value = data.chatModel || CLOUDFLARE_DEFAULT_MODELS.chat
  chatFallbackModel.value = data.chatFallbackModel || CLOUDFLARE_DEFAULT_MODELS.chatFallback
  sttModel.value = data.sttModel || CLOUDFLARE_DEFAULT_MODELS.stt
  ocrModel.value = data.ocrModel || CLOUDFLARE_DEFAULT_MODELS.ocr
  apiToken.value = ''
}

const load = async (): Promise<void> => {
  loading.value = true
  error.value = ''
  const res = await adminRepos.cloudflareAi.getAdminConfig()
  loading.value = false
  if (!res.ok) {
    error.value = res.error.message
    return
  }
  applyConfig(res.data)
}

const sourceLabel = computed(() => {
  const src = config.value?.apiTokenSource ?? 'none'
  if (src === 'db') return t('cloudflareAi.sourceDb')
  if (src === 'env') return t('cloudflareAi.sourceEnv')
  return t('cloudflareAi.sourceNone')
})

const save = async (): Promise<void> => {
  if (saving.value) return
  saving.value = true
  error.value = ''
  const res = await adminRepos.cloudflareAi.updateAdminConfig({
    enabled: enabled.value,
    accountId: accountId.value.trim(),
    apiToken: apiToken.value.trim() || undefined,
    chatModel: chatModel.value.trim() || CLOUDFLARE_DEFAULT_MODELS.chat,
    chatFallbackModel: chatFallbackModel.value.trim() || CLOUDFLARE_DEFAULT_MODELS.chatFallback,
    sttModel: sttModel.value.trim() || CLOUDFLARE_DEFAULT_MODELS.stt,
    ocrModel: ocrModel.value.trim() || CLOUDFLARE_DEFAULT_MODELS.ocr,
  })
  saving.value = false
  if (!res.ok) {
    error.value = res.error.message
    return
  }
  applyConfig(res.data)
  Notify.create({ type: 'positive', message: t('cloudflareAi.saved') })
}

const clearStoredToken = async (): Promise<void> => {
  confirmClearOpen.value = false
  if (saving.value) return
  saving.value = true
  error.value = ''
  const res = await adminRepos.cloudflareAi.updateAdminConfig({
    enabled: enabled.value,
    accountId: accountId.value.trim(),
    clearToken: true,
    chatModel: chatModel.value.trim() || CLOUDFLARE_DEFAULT_MODELS.chat,
    chatFallbackModel: chatFallbackModel.value.trim() || CLOUDFLARE_DEFAULT_MODELS.chatFallback,
    sttModel: sttModel.value.trim() || CLOUDFLARE_DEFAULT_MODELS.stt,
    ocrModel: ocrModel.value.trim() || CLOUDFLARE_DEFAULT_MODELS.ocr,
  })
  saving.value = false
  if (!res.ok) {
    error.value = res.error.message
    return
  }
  applyConfig(res.data)
  Notify.create({ type: 'info', message: t('cloudflareAi.tokenCleared') })
}

onMounted(() => {
  void load()
})
</script>

<template>
  <q-card flat bordered class="q-pa-md q-mt-md" data-testid="cloudflare-ai-admin-card">
    <div class="row items-center justify-between q-gutter-sm q-mb-sm">
      <div class="row items-center q-gutter-sm">
        <q-icon name="mdi-cloud-outline" color="primary" size="28px" aria-hidden="true" />
        <div>
          <p class="text-body1 text-weight-bold q-mb-none">{{ t('cloudflareAi.title') }}</p>
          <p class="text-caption text-grey-7 q-mb-none">{{ t('cloudflareAi.subtitle') }}</p>
        </div>
      </div>
      <q-chip
        :color="config?.configured ? 'positive' : 'grey-7'"
        text-color="white"
        data-testid="cloudflare-ai-status-chip"
      >
        {{ config?.configured ? t('cloudflareAi.configured') : t('cloudflareAi.notConfigured') }}
      </q-chip>
    </div>

    <q-banner
      v-if="error"
      class="bg-negative text-white q-mb-md"
      role="alert"
      data-testid="cloudflare-ai-error"
    >
      {{ error }}
    </q-banner>

    <div class="column q-gutter-md">
      <q-toggle
        v-model="enabled"
        :label="t('cloudflareAi.enabledLabel')"
        :disable="loading || saving"
        data-testid="cloudflare-ai-enabled"
      />

      <q-input
        v-model="accountId"
        outlined
        autocomplete="off"
        :label="t('cloudflareAi.accountIdLabel')"
        :hint="t('cloudflareAi.accountIdHint')"
        :disable="loading || saving"
        data-testid="cloudflare-ai-account-id"
      />

      <div>
        <p class="text-caption text-grey-7 q-mb-xs" data-testid="cloudflare-ai-token-mask">
          {{ t('cloudflareAi.currentToken') }}:
          <strong>{{ config?.apiTokenMasked || t('cloudflareAi.none') }}</strong>
          ({{ sourceLabel }})
        </p>
        <q-input
          v-model="apiToken"
          outlined
          :type="showToken ? 'text' : 'password'"
          autocomplete="new-password"
          :label="t('cloudflareAi.newTokenLabel')"
          :hint="t('cloudflareAi.newTokenHint')"
          :disable="loading || saving"
          data-testid="cloudflare-ai-token-input"
        >
          <template #append>
            <q-btn
              flat
              round
              class="cf-admin-btn"
              :icon="showToken ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
              :aria-label="showToken ? t('cloudflareAi.hideToken') : t('cloudflareAi.showToken')"
              @click="showToken = !showToken"
            />
          </template>
        </q-input>
      </div>

      <div class="row q-col-gutter-sm">
        <div class="col-12 col-sm-6">
          <q-input
            v-model="chatModel"
            outlined
            autocomplete="off"
            :label="t('cloudflareAi.chatModelLabel')"
            :disable="loading || saving"
            data-testid="cloudflare-ai-chat-model"
          />
        </div>
        <div class="col-12 col-sm-6">
          <q-input
            v-model="chatFallbackModel"
            outlined
            autocomplete="off"
            :label="t('cloudflareAi.chatFallbackModelLabel')"
            :disable="loading || saving"
            data-testid="cloudflare-ai-fallback-model"
          />
        </div>
        <div class="col-12 col-sm-6">
          <q-input
            v-model="sttModel"
            outlined
            autocomplete="off"
            :label="t('cloudflareAi.sttModelLabel')"
            :disable="loading || saving"
            data-testid="cloudflare-ai-stt-model"
          />
        </div>
        <div class="col-12 col-sm-6">
          <q-input
            v-model="ocrModel"
            outlined
            autocomplete="off"
            :label="t('cloudflareAi.ocrModelLabel')"
            :disable="loading || saving"
            data-testid="cloudflare-ai-ocr-model"
          />
        </div>
      </div>

      <div class="row items-center justify-between q-gutter-sm">
        <q-btn
          v-if="config?.apiTokenSource === 'db'"
          outline
          color="negative"
          no-caps
          class="cf-admin-btn"
          :label="t('cloudflareAi.clearToken')"
          :disable="loading || saving"
          data-testid="cloudflare-ai-clear-btn"
          @click="confirmClearOpen = true"
        />
        <q-space />
        <q-btn
          color="primary"
          no-caps
          unelevated
          class="cf-admin-btn"
          :label="t('cloudflareAi.save')"
          :loading="saving"
          :disable="loading"
          data-testid="cloudflare-ai-save-btn"
          @click="save"
        />
      </div>
    </div>

    <q-dialog v-model="confirmClearOpen">
      <q-card>
        <q-card-section class="text-h6">{{ t('cloudflareAi.clearTitle') }}</q-card-section>
        <q-card-section>{{ t('cloudflareAi.clearConfirm') }}</q-card-section>
        <q-card-actions align="right">
          <q-btn
            v-close-popup
            flat
            no-caps
            class="cf-admin-btn"
            :label="t('common.cancel')"
            data-testid="cloudflare-ai-clear-cancel"
          />
          <q-btn
            color="negative"
            no-caps
            class="cf-admin-btn"
            :label="t('cloudflareAi.clearToken')"
            data-testid="cloudflare-ai-clear-confirm"
            @click="clearStoredToken"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-card>
</template>

<style scoped>
.cf-admin-btn {
  min-height: 44px;
  min-width: 44px;
}
</style>
