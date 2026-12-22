<script setup lang="ts">
/**
 * Msza na żywo w panelu (#650): wspólny panel odtwarzacza zamiast przekierowania
 * do aplikacji pielgrzyma. Dźwięk gra dalej po zmianie zakładki (ADR-0112).
 *
 * Token nadawcy (#663): tylko admin/superadmin może go wygenerować. Token jest
 * sekretem równym hasłu - trzymamy go wyłącznie w ref tego widoku (bez storage,
 * Pinii z persystencją, adresu URL i logów) i pokazujemy raz po wygenerowaniu.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useClipboard } from '@ordynariat/ui'
import LiveMassPanel from '@ordynariat/ui/LiveMassPanel.vue'
import type { LiveMassBroadcasterToken } from '@ordynariat/api-client'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useLiveMassStore } from '@/stores/liveMass'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useAdminSessionStore()
const liveMass = useLiveMassStore()
const { copy } = useClipboard()

/** Rola admin/superadmin - ta sama bramka co backend broadcaster-token. */
const canGenerateToken = computed(() => session.isAdmin || session.isSuperadmin)
const token = ref<LiveMassBroadcasterToken | null>(null)
const tokenError = ref('')
const generating = ref(false)

const errorMessage = (status: number): string => {
  if (status === 503) return t('liveMass.broadcasterNotConfigured')
  if (status === 403) return t('liveMass.broadcasterForbidden')
  return t('liveMass.broadcasterError')
}

const generateToken = async (): Promise<void> => {
  if (generating.value) return
  generating.value = true
  tokenError.value = ''
  token.value = null
  const res = await adminRepos.liveMass.broadcasterToken()
  generating.value = false
  if (!res.ok) {
    tokenError.value = errorMessage(res.error.status ?? 0)
    return
  }
  token.value = res.data
}

const copyToken = async (): Promise<void> => {
  if (token.value) await copy(token.value.token)
}

/** Godzina wygaśnięcia w lokalnej strefie użytkownika (pl-PL). */
const expiresLabel = computed(() =>
  token.value
    ? new Date(token.value.expiresAt).toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short' })
    : '',
)
</script>

<template>
  <LiveMassPanel
    :player="liveMass"
    :pairing-link="route.fullPath"
    :is-authenticated="session.isAuthenticated"
    :login-label="t('nav.login')"
    @link-consumed="router.replace({ query: {} })"
    @login="router.push({ name: 'admin-login' })"
  />

  <q-card
    v-if="canGenerateToken"
    flat
    bordered
    class="q-mt-md q-pa-md"
    data-testid="broadcaster-token-section"
  >
    <div class="row items-center q-gutter-sm q-mb-md">
      <q-icon name="mdi-key-variant" color="primary" size="28px" aria-hidden="true" />
      <div>
        <p class="text-body1 text-weight-bold q-mb-none">{{ t('liveMass.broadcasterTitle') }}</p>
        <p class="text-caption text-grey-7 q-mb-none">{{ t('liveMass.broadcasterHint') }}</p>
      </div>
    </div>

    <q-banner
      v-if="tokenError"
      class="bg-negative text-white q-mb-md"
      role="alert"
      data-testid="broadcaster-token-error"
    >
      {{ tokenError }}
    </q-banner>

    <q-btn
      color="primary"
      no-caps
      unelevated
      icon="mdi-key-plus"
      class="token-btn"
      :label="t('liveMass.broadcasterGenerate')"
      :loading="generating"
      data-testid="broadcaster-token-generate"
      @click="generateToken"
    />

    <div v-if="token" class="q-mt-md">
      <q-input
        readonly
        :model-value="token.token"
        :label="t('liveMass.broadcasterTokenLabel')"
        class="token-mono"
        autocomplete="off"
        data-testid="broadcaster-token-value"
      >
        <template #append>
          <q-btn
            flat
            round
            icon="mdi-content-copy"
            class="token-btn"
            :aria-label="t('liveMass.broadcasterCopy')"
            data-testid="broadcaster-token-copy"
            @click="copyToken"
          />
        </template>
      </q-input>
      <p class="text-caption text-grey-7 q-mt-sm q-mb-none" data-testid="broadcaster-token-expiry">
        {{ t('liveMass.broadcasterExpires', { time: expiresLabel }) }}
      </p>
    </div>
  </q-card>
</template>

<style scoped>
.token-btn {
  min-height: 44px;
  min-width: 44px;
}

.token-mono :deep(input) {
  font-family: monospace;
}
</style>
