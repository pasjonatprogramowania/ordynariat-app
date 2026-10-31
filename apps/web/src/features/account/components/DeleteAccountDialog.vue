<script setup lang="ts">
/**
 * Dwuetapowe potwierdzenie usunięcia konta (R-04):
 * 1) przepisanie adresu e-mail, 2) kod wysłany na ten adres.
 * Żadna pojedyncza akcja nie usuwa danych - test negatywny tego pilnuje.
 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSessionStore } from '@/stores/session'

const props = defineProps<{ modelValue: boolean; email: string }>()
const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  deleted: []
}>()

const { t } = useI18n()
const session = useSessionStore()

const step = ref<1 | 2>(1)
const confirmText = ref('')
const code = ref('')
const token = ref('')
const error = ref('')
const busy = ref(false)
const done = ref(false)

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      step.value = 1
      confirmText.value = ''
      code.value = ''
      token.value = ''
      error.value = ''
      done.value = false
    }
  },
)

const close = (): void => emit('update:modelValue', false)

const requestDeletion = async (): Promise<void> => {
  error.value = ''
  if (confirmText.value.trim().toLowerCase() !== props.email.trim().toLowerCase()) {
    error.value = t('account.delete.emailMismatch')
    return
  }
  busy.value = true
  try {
    const repos = await session.loadRepos()
    const result = await repos.gdpr.requestDeletion({
      email: confirmText.value.trim(),
      confirmText: confirmText.value.trim(),
    })
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    token.value = result.data.token
    step.value = 2
  } finally {
    busy.value = false
  }
}

const confirmDeletion = async (): Promise<void> => {
  error.value = ''
  if (!/^\d{6}$/.test(code.value.trim())) {
    error.value = t('auth.invalidCode')
    return
  }
  busy.value = true
  try {
    const repos = await session.loadRepos()
    const result = await repos.gdpr.confirmDeletion({
      token: token.value,
      otpCode: code.value.trim(),
    })
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    done.value = true
    session.logout()
    emit('deleted')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog
    :model-value="modelValue"
    persistent
    @update:model-value="(value) => emit('update:modelValue', value)"
  >
    <q-card class="q-pa-md" style="min-width: 320px; max-width: 480px">
      <q-card-section class="text-h6">{{ t('account.delete.title') }}</q-card-section>

      <q-card-section v-if="done" class="text-body2">
        {{ t('account.delete.done') }}
        <q-btn class="full-width q-mt-md" color="primary" no-caps :label="t('common.close')" @click="close" />
      </q-card-section>

      <template v-else>
        <q-card-section class="text-body2">
          {{ t('account.delete.warning') }}
        </q-card-section>

        <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">{{ error }}</q-banner>

        <q-card-section v-if="step === 1">
          <p class="text-body2 q-mb-sm">{{ t('account.delete.typeEmail', { email }) }}</p>
          <q-input
            v-model="confirmText"
            name="confirm-email"
            data-testid="delete-confirm-input"
            :label="email"
            outlined
            autocomplete="off"
            @keyup.enter="requestDeletion"
          />
        </q-card-section>

        <q-card-section v-else>
          <p class="text-body2 q-mb-sm">{{ t('account.delete.enterCode') }}</p>
          <q-input
            v-model="code"
            name="otp-code"
            data-testid="delete-confirm-otp"
            :label="t('auth.codeLabel')"
            inputmode="numeric"
            maxlength="6"
            outlined
            autocomplete="one-time-code"
            @keyup.enter="confirmDeletion"
          />
        </q-card-section>

        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
          <q-btn
            v-if="step === 1"
            color="negative"
            no-caps
            data-testid="account-delete-confirm"
            :loading="busy"
            :label="t('account.delete.continue')"
            @click="requestDeletion"
          />
          <q-btn
            v-else
            color="negative"
            no-caps
            data-testid="account-delete-final"
            :loading="busy"
            :label="t('account.delete.final')"
            @click="confirmDeletion"
          />
        </q-card-actions>
      </template>
    </q-card>
  </q-dialog>
</template>
