<script setup lang="ts">
/**
 * Dialog dodawania użytkownika (zakładka Użytkownicy).
 * Tworzy konto (e-mail + opcjonalna nazwa, rola, pielgrzymka); konto
 * aktywuje się pierwszym logowaniem kodem OTP. Opcja roli `admin`
 * jest widoczna tylko dla superadministratora (prop `canGrantAdmin`).
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { emailSchema } from '@ordynariat/shared'
import type { Pilgrimage } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import { normalizeEmail } from '@/utils/users'

const { t } = useI18n()

const props = defineProps<{
  modelValue: boolean
  pilgrimages: Pilgrimage[]
  canGrantAdmin: boolean
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

const email = ref('')
const name = ref('')
const role = ref<'user' | 'admin'>('user')
const pilgrimage = ref<string | null>(null)
const error = ref('')
const busy = ref(false)

const roleOptions = computed<{ label: string; value: 'user' | 'admin' }[]>(() => {
  const options: { label: string; value: 'user' | 'admin' }[] = [
    { label: t('users.roles.user'), value: 'user' },
  ]
  if (props.canGrantAdmin) options.push({ label: t('users.roles.admin'), value: 'admin' })
  return options
})

const pilgrimageOptions = computed(() =>
  props.pilgrimages.map((item) => ({ label: item.name, value: item.id })),
)

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      email.value = ''
      name.value = ''
      role.value = 'user'
      pilgrimage.value = null
      error.value = ''
      busy.value = false
    }
  },
)

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  const parsed = emailSchema.safeParse(normalizeEmail(email.value))
  if (!parsed.success) {
    error.value = t(parsed.error.issues[0]?.message ?? 'validation.email')
    return
  }
  error.value = ''
  busy.value = true
  try {
    const result = await adminRepos.users.create({
      email: parsed.data,
      ...(name.value.trim() ? { name: name.value.trim() } : {}),
      role: props.canGrantAdmin ? role.value : 'user',
      ...(pilgrimage.value ? { assignedPilgrimage: pilgrimage.value } : {}),
    })
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    Notify.create({ type: 'positive', message: t('users.created') })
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
        <div class="text-h6">{{ t('users.createTitle') }}</div>
      </q-card-section>
      <q-card-section class="admin-dialog-body admin-form">
        <p class="text-body2 text-grey-7 q-ma-none">
          {{ t('users.createHint') }}
        </p>
        <q-banner v-if="error" dense class="bg-negative text-white">
          {{ error }}
        </q-banner>
        <q-input
          v-model="email"
          :label="t('users.email')"
          outlined
          dense
          type="email"
          autocomplete="email"
          :error="Boolean(error)"
          :error-message="error"
          data-testid="admin-user-create-email"
        />
        <q-input
          v-model="name"
          :label="t('users.createNameLabel')"
          outlined
          dense
          autocomplete="name"
          data-testid="admin-user-create-name"
        />
        <q-select
          v-model="role"
          :options="roleOptions"
          emit-value
          map-options
          :label="t('users.role')"
          outlined
          dense
          data-testid="admin-user-create-role"
        />
        <q-select
          v-model="pilgrimage"
          :options="pilgrimageOptions"
          emit-value
          map-options
          clearable
          :label="t('users.pilgrimage')"
          outlined
          dense
          data-testid="admin-user-create-pilgrimage"
        />
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn
          color="primary"
          no-caps
          :label="t('common.add')"
          :loading="busy"
          data-testid="admin-user-create-save"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
