<script setup lang="ts">
/**
 * Weryfikacja kodu OTP - 6 cyfr, ponowne wysłanie z limitem `OTP_RESEND_SECONDS`.
 * Kod wygasa po 15 minutach (ADR-0003) - po wygaśnięciu prosimy o nowy.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { OtpCodeInput, ResendCooldown } from '@ordynariat/ui'
import { otpCodeSchema } from '@ordynariat/shared'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()

const code = ref('')
const error = ref('')
const busy = ref(false)

const valid = computed(() => otpCodeSchema.safeParse(code.value).success)
const email = computed(() => session.pendingEmail)

const verify = async (): Promise<void> => {
  error.value = ''
  if (!valid.value) {
    error.value = t('auth.invalidCode')
    return
  }
  busy.value = true
  try {
    const result = await session.verifyOtp(code.value)
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    await router.push({ name: 'moje-konto' })
  } finally {
    busy.value = false
  }
}

const resend = async (): Promise<void> => {
  error.value = ''
  const result = await session.requestOtp(session.pendingEmail)
  if (!result.ok) error.value = result.error.message
}
</script>

<template>
  <q-page padding>
    <div class="q-mx-auto" style="max-width: 480px">
      <h1 class="text-h5 q-mb-sm">{{ t('auth.codeLabel') }}</h1>
      <p class="text-body2 text-grey-7 q-mb-md">{{ t('auth.codeSent', { email }) }}</p>

      <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">{{ error }}</q-banner>

      <OtpCodeInput
        v-model="code"
        :disabled="busy"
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
        :disable="!valid"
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
  </q-page>
</template>
