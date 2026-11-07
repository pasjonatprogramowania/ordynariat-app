<script setup lang="ts">
/**
 * Zbiorcze przypisywanie uczestników do grupy (E3-07).
 * Po sukcesie logujemy zdarzenie access_logs; błąd logu nie blokuje zapisu.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import type { Group } from '@ordynariat/shared'
import { useAdminSessionStore } from '@/stores/adminSession'

const { t } = useI18n()
const session = useAdminSessionStore()

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  participantIds: string[]
  groups: Group[]
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

type AssignMode = 'set' | 'move' | 'clear'

const mode = ref<AssignMode>('set')
const targetGroupId = ref<string | null>(null)
const busy = ref(false)
const error = ref('')

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      mode.value = 'set'
      targetGroupId.value = null
      error.value = ''
    }
  },
)

const modeOptions = computed(() => [
  { label: t('participants.assignModeSet'), value: 'set' as AssignMode },
  { label: t('participants.assignModeMove'), value: 'move' as AssignMode },
  { label: t('participants.assignModeClear'), value: 'clear' as AssignMode },
])

const groupOptions = computed(() => props.groups.map((g) => ({ label: g.name, value: g.id })))

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  // Tryby przypisz i przenieś to ten sam zapis (nadpisanie pola group);
  // różnią się tylko intencją pokazaną organizatorowi.
  if (mode.value !== 'clear' && !targetGroupId.value) {
    error.value = t('validation.required')
    return
  }
  busy.value = true
  error.value = ''
  try {
    const groupId = mode.value === 'clear' ? null : targetGroupId.value
    const result = await session.repos.groups.assignParticipants(
      props.pilgrimageId,
      props.participantIds,
      groupId,
    )
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    // Błąd logu nie blokuje - przypisanie już się udało.
    const logged = await session.repos.accessLogs.logClientEvent({
      action: 'assign_group',
      pilgrimageId: props.pilgrimageId,
      count: result.data.updated,
    })
    if (!logged.ok) {
      Notify.create({ type: 'warning', message: logged.error.message })
    }
    Notify.create({
      type: 'positive',
      message: t('participants.assignDone', { count: result.data.updated }),
    })
    emit('saved')
    close()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="props.modelValue" persistent @update:model-value="close">
    <q-card class="admin-dialog-card" data-testid="admin-group-assign">
      <q-card-section>
        <div class="text-h6">{{ t('participants.assignTitle') }}</div>
        <div class="text-caption">
          {{ t('participants.assignSelected', { count: props.participantIds.length }) }}
        </div>
      </q-card-section>
      <q-card-section class="admin-dialog-body admin-form">
        <q-banner v-if="error" dense class="bg-negative text-white">{{ error }}</q-banner>
        <q-option-group
          v-model="mode"
          :options="modeOptions"
          :label="t('participants.assignMode')"
          type="radio"
        />
        <q-select
          v-if="mode !== 'clear'"
          v-model="targetGroupId"
          :options="groupOptions"
          emit-value
          map-options
          :label="t('participants.assignTarget')"
          outlined
          dense
        />
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn color="primary" no-caps :label="t('common.confirm')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
