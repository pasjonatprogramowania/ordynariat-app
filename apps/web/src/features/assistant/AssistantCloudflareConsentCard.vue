<script setup lang="ts">
/**
 * Zgoda na asystenta w chmurze Cloudflare Workers AI (ADR-0080, #481).
 * Klucz API jest wyłącznie po stronie serwera; przeglądarka wysyła zapytania tylko za zgodą zalogowanego użytkownika.
 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  isAuthenticated: boolean
  isOnline: boolean
  serverConfigured: boolean
}>()

const emit = defineEmits<{ enable: []; back: [] }>()
const { t } = useI18n()

const consent = ref(false)
</script>

<template>
  <q-card flat bordered data-testid="assistant-cf-consent">
    <q-card-section>
      <p class="text-subtitle1 q-mb-sm">{{ t('assistant.cloudflareTitle') }}</p>
      <p class="text-body2 q-mb-md" data-testid="assistant-cf-consent-warning">
        {{ t('assistant.cloudflareConsentWarning') }}
      </p>

      <q-banner
        v-if="!props.isAuthenticated"
        dense
        rounded
        class="bg-warning text-dark q-mb-md"
        data-testid="assistant-cf-auth-warning"
      >
        {{ t('assistant.cloudflareNeedLogin') }}
      </q-banner>
      <q-banner
        v-else-if="!props.isOnline"
        dense
        rounded
        class="bg-warning text-dark q-mb-md"
        data-testid="assistant-cf-offline-warning"
      >
        {{ t('assistant.cloudflareOffline') }}
      </q-banner>
      <q-banner
        v-else-if="!props.serverConfigured"
        dense
        rounded
        class="bg-warning text-dark q-mb-md"
        data-testid="assistant-cf-unconfigured-warning"
      >
        {{ t('assistant.cloudflareNotConfigured') }}
      </q-banner>

      <q-checkbox
        v-model="consent"
        :label="t('assistant.cloudflareConsentLabel')"
        class="q-mb-md assistant-cf-consent__control"
        data-testid="assistant-cf-consent-checkbox"
      />

      <q-btn
        color="primary"
        no-caps
        unelevated
        class="full-width assistant-cf-consent__control"
        :label="t('assistant.enableCloudflare')"
        :disable="!consent || !props.isAuthenticated || !props.isOnline || !props.serverConfigured"
        data-testid="assistant-cf-enable-btn"
        @click="emit('enable')"
      />
      <q-btn
        flat
        no-caps
        class="full-width q-mt-sm assistant-cf-consent__control"
        :label="t('assistant.backToLocal')"
        data-testid="assistant-cf-back-local"
        @click="emit('back')"
      />
    </q-card-section>
  </q-card>
</template>

<style scoped>
.assistant-cf-consent__control {
  min-height: 44px;
}
</style>
