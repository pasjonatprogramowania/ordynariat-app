<script setup lang="ts">
/**
 * Weryfikacja kodu OTP w panelu. Konto bez roli `admin` kończy na ekranie
 * braku uprawnień - bez wylogowywania (użytkownik może być też pielgrzymem).
 */
import { computed, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { OTP_RESEND_SECONDS, otpCodeSchema } from '@ordynariat/shared'
import { useAdminSessionStore } from '@/stores/adminSession'

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const session = useAdminSessionStore()

const code = ref('')
const error = ref('')
const busy = ref(false)
const now = ref(Date.now())
const timer = window.setInterval(() => (now.value = Date.now()), 1000)
onUnmounted(() => window.clearInterval(timer))

const valid = computed(() => otpCodeSchema.safeParse(code.value).success)
const email = computed(() => session.pendingEmail)
const cooldownLeft = computed(() => Math.max(0, Math.ceil((session.resendAvailableAt - now.value) / 1000)))

const afterLogin = async (): Promise<void> => {
  if (!session.isAdmin) {
    await router.push({ name: 'admin-no-access' })
    return
  }
  const redirect = typeof route.query.redirect === 'string' ? route.query.redirect : null
  await router.push(redirect ?? { name: 'admin-pilgrimages' })
}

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
    await afterLogin()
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

      <q-input
        v-model="code"
        :label="t('auth.codeLabel')"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="6"
        outlined
        class="q-mb-md"
        data-testid="admin-otp-code"
        @keyup.enter="verify"
      />

      <q-btn
        color="primary"
        no-caps
        size="lg"
        class="full-width"
        :loading="busy"
        :disable="!valid"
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
