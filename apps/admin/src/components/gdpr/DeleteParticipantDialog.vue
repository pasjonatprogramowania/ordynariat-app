<script setup lang="ts">
/**
 * Twarde usunięcie danych uczestnika (E3-14 § 4).
 *
 * Odblokowanie wymaga przepisania nazwiska ORAZ zaznaczenia oświadczenia.
 * Serwer dodatkowo weryfikuje nazwisko; kopie bezpieczeństwa trzymamy 12 miesięcy.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { useAdminSessionStore } from '@/stores/adminSession'

const props = defineProps<{
  modelValue: boolean
  participantId: string
  lastName: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  saved: []
}>()

const { t } = useI18n()
const session = useAdminSessionStore()

const confirmation = ref('')
const statement = ref(false)
const busy = ref(false)
const error = ref('')

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const canDelete = computed(
  (): boolean =>
    confirmation.value.trim() === props.lastName.trim() &&
    props.lastName.trim().length > 0 &&
    statement.value &&
    !busy.value,
)

watch(
  () => props.modelValue,
  (value: boolean) => {
    if (value) {
      confirmation.value = ''
      statement.value = false
      error.value = ''
    }
  },
)

const confirmDelete = async (): Promise<void> => {
  if (!canDelete.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await session.repos.consents.executeDeletion(
      props.participantId,
      confirmation.value.trim(),
    )
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    Notify.create({ type: 'positive', message: t('dataRequests.deleteDone') })
    emit('saved')
    open.value = false
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog v-model="open" persistent data-testid="admin-delete-participant">
    <q-card style="min-width: 360px; max-width: 520px">
      <q-card-section>
        <div class="text-h6">{{ t('dataRequests.deleteTitle') }}</div>
      </q-card-section>

      <q-card-section class="q-gutter-sm">
        <q-banner dense class="bg-negative text-white">{{ t('dataRequests.deleteWarning') }}</q-banner>
        <p class="text-caption">{{ t('dataRequests.deleteBackupInfo') }}</p>
        <q-banner v-if="error" dense class="bg-negative text-white">{{ error }}</q-banner>
        <q-input
          v-model="confirmation"
          :label="t('dataRequests.deleteConfirmLabel', { name: lastName })"
          :error="confirmation.length > 0 && confirmation.trim() !== lastName.trim()"
          :error-message="t('validation.confirmation')"
          outlined
          dense
          data-testid="admin-delete-confirm"
        />
        <q-checkbox v-model="statement" :label="t('dataRequests.deleteStatement')" />
      </q-card-section>

      <q-card-actions align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="open = false" />
        <q-btn
          color="negative"
          no-caps
          :label="t('dataRequests.delete')"
          :loading="busy"
          :disable="!canDelete"
          @click="confirmDelete"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
