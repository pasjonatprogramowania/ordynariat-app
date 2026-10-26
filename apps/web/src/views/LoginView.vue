<script setup lang="ts">
/** Logowanie kodem OTP - bez haseł (ADR-0003). Odpowiedź nigdy nie ujawnia, czy konto istnieje. */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()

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
    await router.push({ name: 'logowanie-kod' })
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

      <q-input
        v-model="email"
        :label="t('auth.emailLabel')"
        :hint="t('auth.emailHint')"
        type="email"
        autocomplete="email"
        inputmode="email"
        outlined
        class="q-mb-md"
        data-testid="login-email-input"
        @keyup.enter="submit"
      />

      <q-btn
        color="primary"
        no-caps
        size="lg"
        class="full-width"
        :loading="busy"
        :label="t('auth.sendCode')"
        data-testid="login-submit"
        @click="submit"
      />
      <q-btn
        flat
        color="primary"
        no-caps
        class="full-width q-mt-sm"
        :label="t('common.cancel')"
        :to="{ name: 'plan' }"
      />
    </div>
  </q-page>
</template>
