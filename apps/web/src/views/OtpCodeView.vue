<script setup lang="ts">
/**
 * Weryfikacja kodu OTP - 6 cyfr, ponowne wysłanie z limitem `OTP_RESEND_SECONDS`.
 * Kod wygasa po 15 minutach (ADR-0003) - po wygaśnięciu prosimy o nowy.
 * R-08: po pięciu błędnych próbach UI wymaga wysłania nowego kodu.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { OtpCodeInput, ResendCooldown } from '@ordynariat/ui'
import { OTP_MAX_ATTEMPTS, otpCodeSchema } from '@ordynariat/shared'
import { useSessionStore } from '@/stores/session'
import { postLoginRedirect } from '@/utils/postLoginRedirect'
import { safeRedirectPath } from '@/router/guards'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useSessionStore()

const code = ref('')
const error = ref('')
const busy = ref(false)
const attempts = ref(0)

const valid = computed(() =>
  session.isDemoPending ? code.value === '12345' : otpCodeSchema.safeParse(code.value).success,
)
const blocked = computed(() => attempts.value >= OTP_MAX_ATTEMPTS)

// A-06: po zabiciu procesu WebView wpis OTP mógł wygasnąć albo zniknąć.
// Ekran bez `otpId` nie ma czego weryfikować - wracamy na logowanie.
onMounted(() => {
  if (!session.pendingOtpId) {
    void router.replace({ name: 'logowanie', query: { expired: '1' } })
  }
})

const verify = async (): Promise<void> => {
  error.value = ''
  if (blocked.value) {
    error.value = t('auth.tooManyAttempts')
    return
  }
  if (!valid.value) {
    error.value = t('auth.invalidCode')
    return
  }
  busy.value = true
  try {
    const result = await session.verifyOtp(code.value)
    if (!result.ok) {
      attempts.value += 1
      error.value =
        attempts.value >= OTP_MAX_ATTEMPTS
          ? t('auth.tooManyAttempts')
          : t('auth.attemptsLeft', { count: OTP_MAX_ATTEMPTS - attempts.value })
      return
    }
    const target = postLoginRedirect(session.user?.role)
    if (target.kind === 'admin') {
      // Panel organizatora to osobna aplikacja - pełne przejście, nie router.
      // Sesja trafia do kluczy panelu, żeby nie logować się drugi raz (A-05).
      session.handoffToAdmin()
      window.location.assign(target.href)
      return
    }
    const redirect = safeRedirectPath(route.query.redirect)
    await router.push(redirect ? { path: redirect } : { name: 'moje-konto' })
  } finally {
    busy.value = false
  }
}

const resend = async (): Promise<void> => {
  error.value = ''
  const result = await session.requestOtp(session.pendingEmail)
  if (!result.ok) {
    error.value = result.error.message
    return
  }
  attempts.value = 0
}
</script>

<template>
  <div class="q-layout-padding">
    <div class="q-mx-auto" style="max-width: 480px">
      <h2 class="text-h5 q-mb-sm">{{ t('auth.codeLabel') }}</h2>
      <p class="text-body2 text-grey-7 q-mb-md">{{ t('auth.codeSent') }}</p>

      <q-banner
        v-if="session.isDemoPending"
        dense
        class="bg-info text-white q-mb-md"
        data-testid="otp-demo-hint"
      >
        Konto demo: wpisz kod 12345.
      </q-banner>

      <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">{{ error }}</q-banner>

      <OtpCodeInput
        v-model="code"
        :length="session.isDemoPending ? 5 : 6"
        :disabled="busy || blocked"
        class="q-mb-md"
        data-testid="otp-code-input"
        @submit="verify"
      />

      <q-btn
        color="primary"
        no-caps
        size="lg"
        class="full-width"
        :loading="busy"
        :disable="!valid || blocked"
        :label="t('auth.verify')"
        data-testid="otp-verify"
        @click="verify"
      />

      <ResendCooldown
        :resend-available-at="session.resendAvailableAt"
        :loading="busy"
        data-testid="otp-resend"
        @resend="resend"
      />
    </div>
  </div>
</template>
