<script setup lang="ts">
/** Logowanie organizatora kodem OTP - bez haseł (ADR-0003). */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useAdminSessionStore } from '@/stores/adminSession'
import { userAppHref } from '@/utils/userAppHref'

const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const session = useAdminSessionStore()

/** Droga do aplikacji pielgrzyma - osobna aplikacja, zwykły href (nie trasa). */
const userLoginHref = userAppHref()

const email = ref('')
const error = ref('')
const busy = ref(false)
/** Podpowiedź z kontami demo tylko przy włączonym VITE_DEMO_ACCOUNTS. */
const demoEnabled = import.meta.env.VITE_DEMO_ACCOUNTS === 'true'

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
  <div class="q-layout-padding">
    <div class="q-mx-auto" style="max-width: 480px">
      <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">{{ error }}</q-banner>
      <q-banner v-if="route.query.expired" dense class="bg-warning text-white q-mb-md">
        {{ t('auth.codeExpired') }}
      </q-banner>
      <q-banner v-if="route.query.reason === 'expired'" dense class="bg-warning text-white q-mb-md">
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

      <p v-if="demoEnabled" class="text-caption text-grey-7 q-mt-md" data-testid="admin-login-demo-hint">
        Konta demo: demo@admin.pl (organizator), demo@opiekun.pl (opiekun grupy). Kod: 12345.
      </p>

      <div class="text-center q-mt-md">
        <a :href="userLoginHref" data-testid="admin-login-as-user" class="block q-py-sm text-primary">
          {{ t('auth.userLogin') }}
        </a>
      </div>
    </div>
  </div>
</template>
