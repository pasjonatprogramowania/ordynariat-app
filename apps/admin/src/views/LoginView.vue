<script setup lang="ts">
/** Logowanie organizatora kodem OTP - bez haseł (ADR-0003). */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useAdminSessionStore } from '@/stores/adminSession'

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const session = useAdminSessionStore()

const email = ref('')
const error = ref('')
const busy = ref(false)

const submit = async (): Promise<void> => {
  error.value = ''
  busy.value = true
  try {
    const result = await session.requestOtp(email.value.trim())
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    await router.push({ name: 'admin-otp' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-page padding>
    <div class="q-mx-auto" style="max-width: 480px">
      <h1 class="text-h5 q-mb-md">{{ t('auth.title') }}</h1>

      <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">{{ error }}</q-banner>
      <q-banner v-if="route.query.redirect" dense class="bg-warning text-black q-mb-md">
        {{ t('auth.sessionExpired') }}
      </q-banner>

      <q-input
        v-model="email"
        :label="t('auth.emailLabel')"
        :hint="t('auth.emailHint')"
        type="email"
        autocomplete="email"
        inputmode="email"
        outlined
        class="q-mb-md"
        data-testid="admin-login-email"
        @keyup.enter="submit"
      />

      <q-btn
        color="primary"
        no-caps
        size="lg"
        class="full-width"
        :loading="busy"
        :label="t('auth.sendCode')"
        data-testid="admin-login-submit"
        @click="submit"
      />
    </div>
  </q-page>
</template>
