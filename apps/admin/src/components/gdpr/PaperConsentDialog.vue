<script setup lang="ts">
/**
 * Dialog zgody papierowej (E3-14 § 2) - ręczne wprowadzenie zgody
 * podpisanej na papierze przez uczestnika.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import type { ConsentType, Participant } from '@ordynariat/shared'
import { normalizeCustomConsentType } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  saved: []
}>()

const { t } = useI18n()

const participants = ref<Participant[]>([])
const loading = ref(false)
const busy = ref(false)
const error = ref('')

const participantId = ref('')
const consentType = ref<ConsentType>('processing')
const customType = ref('')
const signedAt = ref(new Date().toISOString().slice(0, 10))
const textVersion = ref('')

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const typeOptions = computed(() => [
  { value: 'processing', label: t('consents.types.processing') },
  { value: 'health_data', label: t('consents.types.health_data') },
  { value: 'photo', label: t('consents.types.photo') },
  { value: 'other', label: t('consents.types.other') },
])

/** Własny typ wymaga nazwy; stałe typy jej nie mają. */
const isOther = computed((): boolean => consentType.value === 'other')

const canSave = computed(
  (): boolean =>
    participantId.value.length > 0 &&
    signedAt.value.length > 0 &&
    textVersion.value.trim().length > 0 &&
    (!isOther.value || normalizeCustomConsentType(customType.value).length > 0) &&
    !busy.value,
)

/** Uczestnicy stronami po 500 - lista do wyboru osoby. */
const loadParticipants = async (): Promise<void> => {
  loading.value = true
  error.value = ''
  try {
    const collected: Participant[] = []
    let page = 1
    let totalPages = 1
    do {
      const result = await adminRepos.participants.listPage(props.pilgrimageId, {
        page,
        perPage: 500,
        sort: 'last_name',
      })
      if (!result.ok) {
        error.value = result.error.message
        return
      }
      totalPages = result.data.totalPages
      collected.push(...result.data.items)
      page += 1
    } while (page <= totalPages)
    participants.value = collected
  } finally {
    loading.value = false
  }
}

watch(
  () => props.modelValue,
  (value: boolean) => {
    if (value) {
      error.value = ''
      participantId.value = ''
      consentType.value = 'processing'
      customType.value = ''
      signedAt.value = new Date().toISOString().slice(0, 10)
      textVersion.value = ''
      void loadParticipants()
    }
  },
)

const save = async (): Promise<void> => {
  if (!canSave.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await adminRepos.consents.recordPaper({
      participantId: participantId.value,
      type: consentType.value,
      customType: isOther.value ? normalizeCustomConsentType(customType.value) : undefined,
      acceptedAt: new Date(signedAt.value).toISOString(),
      textVersion: textVersion.value.trim(),
      expectedUpdatedAt: participants.value.find((p) => p.id === participantId.value)?.updatedAt,
    })
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    await adminRepos.accessLogs.logClientEvent({
      action: 'create_consent',
      pilgrimageId: props.pilgrimageId,
      details: 'paper',
    })
    Notify.create({ type: 'positive', message: t('consents.paperSaved') })
    emit('saved')
    open.value = false
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog v-model="open" persistent data-testid="admin-consent-paper">
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ t('consents.paperTitle') }}</div>
        <p class="text-caption text-grey-7">{{ t('consents.paperHint') }}</p>
      </q-card-section>

      <q-card-section class="admin-dialog-body admin-form">
        <q-banner v-if="error" dense class="bg-negative text-white">{{ error }}</q-banner>
        <q-select
          v-model="participantId"
          :options="participants.map((p) => ({ value: p.id, label: `${p.lastName} ${p.firstName}` }))"
          emit-value
          map-options
          use-input
          :label="t('consents.participant')"
          :loading="loading"
          outlined
          dense
        />
        <q-select
          v-model="consentType"
          :options="typeOptions"
          emit-value
          map-options
          :label="t('consents.type')"
          outlined
          dense
          data-testid="admin-consent-type"
        />
        <q-input
          v-if="isOther"
          v-model="customType"
          :label="t('consents.types.other')"
          outlined
          dense
          maxlength="120"
          counter
          data-testid="admin-consent-custom-type"
        />
        <q-input v-model="signedAt" :label="t('consents.paperDate')" type="date" outlined dense />
        <q-input v-model="textVersion" :label="t('consents.paperVersion')" outlined dense />
      </q-card-section>

      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="open = false" />
        <q-btn
          color="primary"
          no-caps
          :label="t('common.save')"
          :loading="busy"
          :disable="!canSave"
          data-testid="admin-consent-save"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
