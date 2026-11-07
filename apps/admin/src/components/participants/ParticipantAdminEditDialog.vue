<script setup lang="ts">
/**
 * Edycja administracyjna uczestnika - status, grupa, telefon, notatki,
 * rozmiar koszulki, kontakty i dane o zdrowiu. Zapis przez `updateAdmin`.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Group, Participant, ParticipantStatus, ShirtSize } from '@ordynariat/shared'
import { participantAdminEditSchema } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import { PARTICIPANT_STATUSES, SHIRT_SIZES, participantStatusKey } from '@/utils/participants'

const props = defineProps<{
  modelValue: boolean
  participant: Participant | null
  groups: Group[]
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  saved: [participant: Participant]
}>()

const { t } = useI18n()

const status = ref<ParticipantStatus>('pending')
const groupId = ref<string | null>(null)
const phone = ref('')
const notes = ref('')
const shirtSize = ref<ShirtSize | '' | null>('')
const healthNotes = ref('')
const emergencyContactName = ref('')
const emergencyContactPhone = ref('')
const busy = ref(false)
const error = ref('')
const fieldErrors = ref<Record<string, string>>({})

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

watch(
  () => props.participant,
  (participant: Participant | null) => {
    error.value = ''
    fieldErrors.value = {}
    if (!participant) return
    status.value = participant.status
    groupId.value = participant.group ?? null
    phone.value = participant.phone
    notes.value = participant.notes ?? ''
    shirtSize.value = participant.shirtSize ?? ''
    healthNotes.value = participant.healthNotes ?? ''
    emergencyContactName.value = participant.emergencyContactName ?? ''
    emergencyContactPhone.value = participant.emergencyContactPhone ?? ''
  },
  { immediate: true },
)

const validate = (): boolean => {
  const parsed = participantAdminEditSchema.safeParse({
    status: status.value,
    groupId: groupId.value,
    phone: phone.value,
    shirtSize: shirtSize.value === '' || shirtSize.value === null ? null : shirtSize.value,
    healthNotes: healthNotes.value,
    emergencyContactName: emergencyContactName.value,
    emergencyContactPhone: emergencyContactPhone.value,
    notes: notes.value,
  })
  if (!parsed.success) {
    const found: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      found[String(issue.path[0] ?? 'form')] = t(issue.message)
    }
    fieldErrors.value = found
    return false
  }
  fieldErrors.value = {}
  return true
}

const save = async (): Promise<void> => {
  if (!props.participant) return
  if (!validate()) return
  busy.value = true
  error.value = ''
  try {
    const result = await adminRepos.participants.updateAdmin(
      props.participant.id,
      {
        status: status.value,
        groupId: groupId.value,
        phone: phone.value.trim(),
        notes: notes.value.trim() || null,
        shirtSize: shirtSize.value === '' || shirtSize.value === null ? null : shirtSize.value,
        healthNotes: healthNotes.value.trim() || null,
        emergencyContactName: emergencyContactName.value.trim() || null,
        emergencyContactPhone: emergencyContactPhone.value.trim() || null,
      },
      props.participant.updatedAt,
    )
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    emit('saved', result.data)
    open.value = false
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog v-model="open" persistent>
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ t('participants.editTitle') }}</div>
      </q-card-section>

      <q-card-section class="admin-dialog-body admin-form">
        <q-banner v-if="error" dense class="bg-negative text-white">{{ error }}</q-banner>
        <q-select
          v-model="status"
          :options="PARTICIPANT_STATUSES.map((s) => ({ label: t(participantStatusKey(s)), value: s }))"
          emit-value
          map-options
          :label="t('participants.status')"
          outlined
          dense
          :error="Boolean(fieldErrors.status)"
          :error-message="fieldErrors.status"
        />
        <q-select
          v-model="groupId"
          :options="[
            { value: null, label: t('participants.noGroup') },
            ...groups.map((g) => ({ value: g.id, label: g.name })),
          ]"
          emit-value
          map-options
          :label="t('participants.group')"
          outlined
          dense
          clearable
          :error="Boolean(fieldErrors.groupId)"
          :error-message="fieldErrors.groupId"
        />
        <q-input
          v-model="phone"
          :label="t('participants.phone')"
          outlined
          dense
          :error="Boolean(fieldErrors.phone)"
          :error-message="fieldErrors.phone"
        />
        <q-select
          v-model="shirtSize"
          :options="[...SHIRT_SIZES]"
          clearable
          :label="t('participants.shirtSize')"
          outlined
          dense
          :error="Boolean(fieldErrors.shirtSize)"
          :error-message="fieldErrors.shirtSize"
        />
        <q-input
          v-model="emergencyContactName"
          :label="t('participants.emergencyContact')"
          outlined
          dense
          :error="Boolean(fieldErrors.emergencyContactName)"
          :error-message="fieldErrors.emergencyContactName"
        />
        <q-input
          v-model="emergencyContactPhone"
          :label="t('participants.phone')"
          outlined
          dense
          :error="Boolean(fieldErrors.emergencyContactPhone)"
          :error-message="fieldErrors.emergencyContactPhone"
        />
        <q-input
          v-model="notes"
          :label="t('participants.notes')"
          type="textarea"
          outlined
          dense
          :error="Boolean(fieldErrors.notes)"
          :error-message="fieldErrors.notes"
        />
        <q-input
          v-model="healthNotes"
          :label="t('participants.healthNotes')"
          type="textarea"
          outlined
          dense
          :error="Boolean(fieldErrors.healthNotes)"
          :error-message="fieldErrors.healthNotes"
        />
      </q-card-section>

      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="open = false" />
        <q-btn
          color="primary"
          no-caps
          :label="t('common.save')"
          :loading="busy"
          data-testid="admin-participant-edit"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
