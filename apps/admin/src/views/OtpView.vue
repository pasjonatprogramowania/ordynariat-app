<script setup lang="ts">
/**
 * Weryfikacja kodu OTP w panelu. Konto bez roli personelu (`admin`/`opiekun`,
 * ADR-0042) kończy na ekranie braku uprawnień - bez wylogowywania
 * (użytkownik może być też pielgrzymem).
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { OtpCodeInput, ResendCooldown } from '@ordynariat/ui'
import { otpCodeSchema } from '@ordynariat/shared'
import { useAdminSessionStore } from '@/stores/adminSession'

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const session = useAdminSessionStore()

const code = ref('')
const error = ref('')
const busy = ref(false)

const valid = computed(() =>
  session.isDemoPending ? code.value === '12345' : otpCodeSchema.safeParse(code.value).success,
)
const email = computed(() => session.pendingEmail)

const afterLogin = async (): Promise<void> => {
  if (!session.isStaff) {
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
  <div class="q-layout-padding">
    <div class="q-mx-auto" style="max-width: 480px">
      <p class="text-body2 text-grey-7 q-mb-md">{{ t('auth.codeSent', { email }) }}</p>

      <q-banner
        v-if="session.isDemoPending"
        dense
        class="bg-info text-white q-mb-md"
        data-testid="admin-otp-demo-hint"
      >
        Konto demo: wpisz kod 12345.
      </q-banner>
      <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">{{ error }}</q-banner>

      <OtpCodeInput
        v-model="code"
        :length="session.isDemoPending ? 5 : 6"
        :disabled="busy"
        class="q-mb-md"
        data-testid="admin-otp-code"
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
        data-testid="admin-otp-verify"
        @click="verify"
      />

      <ResendCooldown :resend-available-at="session.resendAvailableAt" :loading="busy" @resend="resend" />
    </div>
  </div>
</template>
