<script setup lang="ts">
/**
 * Ręczne dodawanie uczestnika (panel organizatora).
 * Pola jak import CSV (imię, nazwisko, e-mail, telefon + grupa);
 * status `pending` nadaje hook serwera, a zgodę na przetwarzanie
 * formularz (tak samo jak import). Grupa jest dopisywana osobnym
 * `updateAdmin`, bo `participants.create` jej nie przyjmuje.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { emailSchema, phoneSchema } from '@ordynariat/shared'
import type { Group, Participant } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  groups: Group[]
}>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'created', participant: Participant): void
}>()

const { t } = useI18n()

const firstName = ref('')
const lastName = ref('')
const email = ref('')
const phone = ref('')
const groupId = ref<string | null>(null)
const error = ref('')
const busy = ref(false)

const groupOptions = computed(() => [
  { label: t('participants.noGroup'), value: null },
  ...props.groups.map((group) => ({ label: group.name, value: group.id })),
])

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      firstName.value = ''
      lastName.value = ''
      email.value = ''
      phone.value = ''
      groupId.value = null
      error.value = ''
      busy.value = false
    }
  },
)

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  const first = firstName.value.trim()
  const last = lastName.value.trim()
  const mail = email.value.trim()
  const tel = phone.value.trim()
  if (!first) {
    error.value = t('validation.firstName')
    return
  }
  if (!last) {
    error.value = t('validation.lastName')
    return
  }
  if (!emailSchema.safeParse(mail).success) {
    error.value = t('validation.email')
    return
  }
  if (!phoneSchema.safeParse(tel).success) {
    error.value = t('validation.phone')
    return
  }
  error.value = ''
  busy.value = true
  try {
    const result = await adminRepos.participants.create({
      pilgrimageId: props.pilgrimageId,
      firstName: first,
      lastName: last,
      email: mail,
      phone: tel,
      consentProcessing: true,
      consentHealth: false,
      consentImage: false,
    })
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    let created = result.data
    if (groupId.value) {
      const grouped = await adminRepos.participants.updateAdmin(
        created.id,
        { groupId: groupId.value },
        created.updatedAt,
      )
      if (grouped.ok) {
        created = grouped.data
      } else {
        Notify.create({ type: 'negative', message: grouped.error.message || t('common.error') })
      }
    }
    Notify.create({ type: 'positive', message: t('participants.createdOk') })
    close()
    emit('created', created)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="modelValue" persistent @update:model-value="emit('update:modelValue', $event)">
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ t('participants.createTitle') }}</div>
      </q-card-section>
      <q-card-section class="admin-dialog-body admin-form">
        <p class="text-body2 text-grey-7 q-ma-none">
          {{ t('participants.createHint') }}
        </p>
        <q-banner
          v-if="error"
          dense
          class="bg-negative text-white"
          data-testid="admin-participant-create-error"
        >
          {{ error }}
        </q-banner>
        <q-input
          v-model="firstName"
          :label="t('participants.firstName')"
          outlined
          dense
          autocomplete="given-name"
          data-testid="admin-participant-create-first-name"
        />
        <q-input
          v-model="lastName"
          :label="t('participants.lastName')"
          outlined
          dense
          autocomplete="family-name"
          data-testid="admin-participant-create-last-name"
        />
        <q-input
          v-model="email"
          :label="t('participants.email')"
          outlined
          dense
          type="email"
          autocomplete="email"
          data-testid="admin-participant-create-email"
        />
        <q-input
          v-model="phone"
          :label="t('participants.phone')"
          outlined
          dense
          type="tel"
          inputmode="tel"
          autocomplete="tel"
          data-testid="admin-participant-create-phone"
        />
        <q-select
          v-model="groupId"
          :options="groupOptions"
          emit-value
          map-options
          :label="t('participants.group')"
          outlined
          dense
          data-testid="admin-participant-create-group"
        />
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn
          color="primary"
          no-caps
          :label="t('common.add')"
          :loading="busy"
          data-testid="admin-participant-create-save"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
