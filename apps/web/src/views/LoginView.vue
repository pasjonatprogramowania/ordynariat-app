<script setup lang="ts">
/** Logowanie kodem OTP - bez haseł (ADR-0003). Odpowiedź nigdy nie ujawnia, czy konto istnieje. */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { emailSchema } from '@ordynariat/shared'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useSessionStore()

const email = ref('')
const error = ref('')
const emailError = ref('')
const busy = ref(false)
/** Podpowiedź z kontami demo tylko przy włączonym VITE_DEMO_ACCOUNTS. */
const demoEnabled = import.meta.env.VITE_DEMO_ACCOUNTS === 'true'

/** Feedback przed kliknięciem: blur waliduje e-mail tym samym schematem co store. */
const validateEmail = (): void => {
  const parsed = emailSchema.safeParse(email.value.trim())
  emailError.value = parsed.success ? '' : t(parsed.error.issues[0]?.message ?? 'validation.email')
}

const submit = async (): Promise<void> => {
  error.value = ''
  busy.value = true
  try {
    const result = await session.requestOtp(email.value.trim())
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    await router.push({
      name: 'logowanie-kod',
      query: typeof route.query.redirect === 'string' ? { redirect: route.query.redirect } : {},
    })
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

      <q-input
        v-model="email"
        name="email"
        :label="t('auth.emailLabel')"
        :hint="t('auth.emailHint')"
        :error-message="emailError"
        :error="!!emailError"
        type="email"
        autocomplete="email"
        inputmode="email"
        outlined
        class="q-mb-md"
        data-testid="login-email-input"
        @blur="validateEmail"
        @update:model-value="emailError = ''"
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
        :label="t('auth.continueWithoutLogin')"
        :to="{ name: 'modlitwy' }"
      />

      <p v-if="demoEnabled" class="text-caption text-grey-7 q-mt-md" data-testid="login-demo-hint">
        Konta demo: demo@user.pl (użytkownik), demo@admin.pl (organizator - po zalogowaniu przejście do panelu
        /admin/), demo@opiekun.pl (opiekun grupy). Kod: 12345.
      </p>
    </div>
  </div>
</template>
