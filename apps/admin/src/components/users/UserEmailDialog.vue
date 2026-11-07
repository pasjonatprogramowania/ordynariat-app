<script setup lang="ts">
/**
 * Dialog zmiany adresu e-mail użytkownika (E3-11).
 * Jedyna ścieżka odzyskania dostępu (logowanie kodem OTP na nowy adres).
 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { emailSchema } from '@ordynariat/shared'
import type { AdminUser } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import { normalizeEmail } from '@/utils/users'

const { t } = useI18n()

const props = defineProps<{ modelValue: boolean; user: AdminUser | null }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

const email = ref('')
const error = ref('')
const busy = ref(false)

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      email.value = ''
      error.value = ''
      busy.value = false
    }
  },
)

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  const target = props.user
  if (!target) return
  const parsed = emailSchema.safeParse(normalizeEmail(email.value))
  if (!parsed.success) {
    error.value = t(parsed.error.issues[0]?.message ?? 'validation.email')
    return
  }
  error.value = ''
  busy.value = true
  try {
    const result = await adminRepos.users.changeEmail(target.id, parsed.data, {
      expectedUpdatedAt: target.updatedAt,
    })
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    Notify.create({ type: 'positive', message: t('users.emailChanged') })
    close()
    emit('saved')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="modelValue" persistent @update:model-value="emit('update:modelValue', $event)">
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ t('users.emailTitle') }}</div>
      </q-card-section>
      <q-card-section class="admin-dialog-body admin-form">
        <!-- Ostrzeżenie: kod OTP trafi na nowy adres. -->
        <q-banner dense class="bg-warning text-black">
          {{ t('users.emailWarning') }}
        </q-banner>
        <q-banner v-if="error" dense class="bg-negative text-white">
          {{ error }}
        </q-banner>
        <q-input
          v-model="email"
          :label="t('users.emailLabel')"
          outlined
          dense
          type="email"
          :error="Boolean(error)"
          :error-message="error"
        />
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn
          color="primary"
          no-caps
          :label="t('common.save')"
          :loading="busy"
          data-testid="admin-user-email-change"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
