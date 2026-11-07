<script setup lang="ts">
/**
 * Dialog nadawania/odbierania roli organizatora (E3-11).
 * Nadanie wymaga przepisania adresu e-mail; odebrania sobie samemu blokuje
 * `canRevokeAdmin`. To jedyne miejsce nadania roli `admin`.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import type { AdminUser } from '@ordynariat/shared'
import { useAdminSessionStore } from '@/stores/adminSession'
import { canRevokeAdmin, confirmationMatches } from '@/utils/users'

const { t } = useI18n()
const session = useAdminSessionStore()

const props = defineProps<{ modelValue: boolean; user: AdminUser | null; currentUserId: string | null }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

const confirmation = ref('')
const busy = ref(false)

/** Czy dialog dotyczy użytkownika z rolą admina (odbiór), czy bez (nadanie). */
const isRevoke = computed(() => props.user?.role === 'admin')

/** Blokada odebrania roli sobie samemu - z komunikatem dla organizatora. */
const selfRevokeBlocked = computed(
  () => isRevoke.value && props.user !== null && !canRevokeAdmin(props.currentUserId, props.user.id),
)

/** Przepisany adres musi zgadzać się z adresem użytkownika (nadanie roli). */
const confirmationOk = computed(
  () => props.user !== null && confirmationMatches(confirmation.value, props.user.email),
)

const canSave = computed(() => {
  if (props.user === null || busy.value) return false
  if (isRevoke.value) return !selfRevokeBlocked.value
  return confirmationOk.value
})

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      confirmation.value = ''
      busy.value = false
    }
  },
)

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  const target = props.user
  if (!target || !canSave.value) return
  busy.value = true
  try {
    const result = await session.repos.users.setRole(target.id, isRevoke.value ? 'user' : 'admin', {
      expectedUpdatedAt: target.updatedAt,
    })
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    Notify.create({ type: 'positive', message: t(isRevoke.value ? 'users.revoked' : 'users.granted') })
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
        <div class="text-h6">{{ isRevoke ? t('users.revokeTitle') : t('users.grantTitle') }}</div>
      </q-card-section>
      <q-card-section class="admin-dialog-body admin-form">
        <!-- Ostrzeżenie o utracie dostępu do panelu po odebraniu roli. -->
        <q-banner v-if="isRevoke" dense class="bg-warning text-black">
          {{ t('users.revokeConfirm', { email: user?.email ?? '' }) }}
        </q-banner>
        <q-banner v-if="selfRevokeBlocked" dense class="bg-negative text-white">
          {{ t('users.cannotRevokeSelf') }}
        </q-banner>
        <template v-else-if="!isRevoke && user">
          <p>{{ t('users.grantHint', { email: user.email }) }}</p>
          <q-input
            v-model="confirmation"
            :label="t('users.email')"
            :error-message="t('users.confirmEmail')"
            :error="confirmation.length > 0 && !confirmationOk"
            outlined
            dense
          />
        </template>
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn
          color="primary"
          no-caps
          :label="isRevoke ? t('users.revoke') : t('users.grant')"
          :loading="busy"
          :disable="!canSave"
          :data-testid="isRevoke ? 'admin-user-role-revoke' : 'admin-user-role-grant'"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
