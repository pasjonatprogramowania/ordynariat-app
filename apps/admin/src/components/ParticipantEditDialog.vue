<script setup lang="ts">
/**
 * Dialog edycji uczestnika (E3-05): walidacja zod, PATCH tylko ze zmienionymi
 * polami, obsługa konfliktu (409), braku uprawnień (403) i błędów pól (422).
 *
 * PESEL nie jest polem formularza - edytuje się wyłącznie dane administracyjne
 * i kontaktowe (ADR-0010 § 2).
 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { participantAdminEditSchema } from '@ordynariat/shared'
import type { Group, Participant } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import {
  SHIRT_SIZES,
  buildParticipantAdminPatch,
  formFieldFromServer,
  participantEditErrorKind,
  toParticipantForm,
} from '@/utils/participants'
import type { ParticipantAdminForm } from '@/utils/participants'

const props = defineProps<{
  modelValue: boolean
  participant: Participant
  groups: Group[]
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  saved: [participant: Participant]
  refresh: []
}>()

const { t } = useI18n()

const form = ref<ParticipantAdminForm>(toParticipantForm(props.participant))
const errors = ref<Record<string, string>>({})
const conflict = ref(false)
const busy = ref(false)

watch(
  () => [props.modelValue, props.participant] as const,
  ([open]) => {
    if (!open) return
    form.value = toParticipantForm(props.participant)
    errors.value = {}
    conflict.value = false
  },
  { immediate: true },
)

const close = (): void => {
  if (!busy.value) emit('update:modelValue', false)
}

const validate = (): ParticipantAdminForm | null => {
  const parsed = participantAdminEditSchema.safeParse(form.value)
  if (!parsed.success) {
    const found: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      found[String(issue.path[0] ?? 'form')] = t(issue.message)
    }
    errors.value = found
    return null
  }
  errors.value = {}
  return form.value
}

const save = async (): Promise<void> => {
  const values = validate()
  if (!values) return
  const patch = buildParticipantAdminPatch(props.participant, values)
  if (Object.keys(patch).length === 0) {
    Notify.create({ type: 'info', message: t('participants.noChanges') })
    close()
    return
  }
  busy.value = true
  conflict.value = false
  try {
    const result = await adminRepos.participants.updateAdmin(
      props.participant.id,
      patch,
      props.participant.updatedAt,
    )
    if (!result.ok) {
      const kind = participantEditErrorKind(result.error)
      if (kind === 'conflict') {
        conflict.value = true
        errors.value = { form: t('participants.conflict') }
      } else if (kind === 'forbidden') {
        errors.value = { form: t('participants.forbidden') }
      } else if (kind === 'validation') {
        const fields: Record<string, string> = {}
        for (const detail of result.error.details ?? []) {
          const field = formFieldFromServer(detail.path)
          if (field) fields[field] = t('participants.invalidField')
        }
        errors.value = Object.keys(fields).length > 0 ? fields : { form: result.error.message }
      } else {
        errors.value = { form: result.error.message }
      }
      return
    }
    emit('saved', result.data)
    emit('update:modelValue', false)
    Notify.create({ type: 'positive', message: t('participants.saved') })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="modelValue" persistent @update:model-value="close">
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ t('participants.editTitle') }}</div>
        <div class="text-caption text-grey-7">{{ participant.firstName }} {{ participant.lastName }}</div>
      </q-card-section>

      <q-card-section class="admin-dialog-body admin-form">
        <q-banner
          v-if="errors.form"
          dense
          class="bg-negative text-white"
          data-testid="admin-participant-error"
        >
          {{ errors.form }}
          <template v-if="conflict" #action>
            <q-btn
              flat
              no-caps
              color="white"
              :label="t('participants.refreshData')"
              data-testid="admin-participant-refresh"
              @click="emit('refresh')"
            />
          </template>
        </q-banner>

        <div class="row q-col-gutter-sm">
          <div class="col-12 col-sm-6">
            <q-select
              v-model="form.status"
              :options="
                ['pending', 'confirmed', 'waitlist', 'cancelled'].map((s) => ({
                  label: t(`participants.statusLabel.${s}`),
                  value: s,
                }))
              "
              emit-value
              map-options
              :label="t('participants.status')"
              outlined
              dense
              data-testid="admin-participant-status"
            />
          </div>
          <div class="col-12 col-sm-6">
            <q-select
              v-model="form.groupId"
              :options="groups.map((g) => ({ label: g.name, value: g.id }))"
              emit-value
              map-options
              clearable
              :label="t('participants.group')"
              outlined
              dense
            />
          </div>
        </div>

        <div class="row q-col-gutter-sm">
          <div class="col-12 col-sm-6">
            <q-input
              v-model="form.phone"
              :label="t('participants.phone')"
              :error="Boolean(errors.phone)"
              :error-message="errors.phone"
              outlined
              dense
            />
          </div>
          <div class="col-12 col-sm-6">
            <q-select
              v-model="form.shirtSize"
              :options="SHIRT_SIZES"
              clearable
              :label="t('participants.shirtSize')"
              outlined
              dense
            />
          </div>
        </div>

        <div class="row q-col-gutter-sm">
          <div class="col-12 col-sm-6">
            <q-input
              v-model="form.emergencyContactName"
              :label="t('participants.emergencyContactName')"
              :error="Boolean(errors.emergencyContactName)"
              :error-message="errors.emergencyContactName"
              outlined
              dense
            />
          </div>
          <div class="col-12 col-sm-6">
            <q-input
              v-model="form.emergencyContactPhone"
              :label="t('participants.emergencyContactPhone')"
              :error="Boolean(errors.emergencyContactPhone)"
              :error-message="errors.emergencyContactPhone"
              outlined
              dense
            />
          </div>
        </div>

        <q-input
          v-model="form.healthNotes"
          :label="t('participants.healthNotes')"
          type="textarea"
          autogrow
          outlined
          dense
          :error="Boolean(errors.healthNotes)"
          :error-message="errors.healthNotes"
        />

        <q-input
          v-model="form.notes"
          :label="t('participants.notes')"
          type="textarea"
          autogrow
          outlined
          dense
        />
      </q-card-section>

      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" :disable="busy" @click="close" />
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
