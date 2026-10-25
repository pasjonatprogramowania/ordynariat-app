<script setup lang="ts">
/**
 * Weryfikacja kodu OTP - 6 cyfr, ponowne wysłanie z limitem `OTP_RESEND_SECONDS`.
 * Kod wygasa po 15 minutach (ADR-0003) - po wygaśnięciu prosimy o nowy.
 */
import { computed, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { OTP_MAX_ATTEMPTS, OTP_RESEND_SECONDS, otpCodeSchema } from '@ordynariat/shared'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()

const code = ref('')
const error = ref('')
const busy = ref(false)
const attempts = ref(0)
const now = ref(Date.now())
const timer = window.setInterval(() => (now.value = Date.now()), 1000)
onUnmounted(() => window.clearInterval(timer))

const valid = computed(() => otpCodeSchema.safeParse(code.value).success)
const cooldownLeft = computed(() => Math.max(0, Math.ceil((session.resendAvailableAt - now.value) / 1000)))
const blocked = computed(() => attempts.value >= OTP_MAX_ATTEMPTS)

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
    await router.push({ name: 'moje-konto' })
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
  <q-page padding>
    <div class="q-mx-auto" style="max-width: 480px">
      <h1 class="text-h5 q-mb-sm">{{ t('auth.codeLabel') }}</h1>
      <p class="text-body2 text-grey-7 q-mb-md">{{ t('auth.codeSent') }}</p>

      <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">{{ error }}</q-banner>

      <q-input
        v-model="code"
        :label="t('auth.codeLabel')"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="6"
        outlined
        class="q-mb-md"
        @keyup.enter="verify"
      />

      <q-btn
        color="primary"
        no-caps
        size="lg"
        class="full-width"
        :loading="busy"
        :disable="!valid || blocked"
        :label="t('auth.verify')"
        @click="verify"
      />

      <q-btn
        flat
        color="primary"
        no-caps
        class="full-width q-mt-sm"
        :disable="cooldownLeft > 0"
        :label="cooldownLeft > 0 ? t('auth.cooldown', { seconds: cooldownLeft }) : t('auth.resend')"
        @click="resend"
      />
      <p class="text-caption text-grey-7 q-mt-xs text-center">
        {{ t('auth.resendHint', { seconds: OTP_RESEND_SECONDS }) }}
      </p>
    </div>
  </q-page>
</template>
