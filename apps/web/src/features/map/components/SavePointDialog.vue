<script setup lang="ts">
/**
 * Zapis prywatnego punktu z mapy (PR-11). Współrzędne pochodzą ze środka
 * aktualnego widoku mapy - użytkownik ustawia miejsce, zanim otworzy formularz.
 */
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { notifyLater } from '@/app/notifyLater'
import { useUserPointsStore } from '@/stores/userPoints'

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  lat: number
  lng: number
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  saved: []
}>()

const { t } = useI18n()
const points = useUserPointsStore()

const name = ref('')
const note = ref('')
const saving = ref(false)

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return
    name.value = ''
    note.value = ''
  },
)

const close = (): void => emit('update:modelValue', false)

const coords = (): string =>
  `${props.lat.toLocaleString('pl-PL', { maximumFractionDigits: 5 })}, ${props.lng.toLocaleString('pl-PL', { maximumFractionDigits: 5 })}`

const save = async (): Promise<void> => {
  const label = name.value.trim()
  if (!label || !props.pilgrimageId) return
  saving.value = true
  try {
    const added = await points.add(
      props.pilgrimageId,
      label,
      props.lat,
      props.lng,
      note.value.trim() || undefined,
    )
    if (!added) {
      notifyLater({ type: 'negative', message: points.error ?? t('map.pointError') })
      return
    }
    close()
    notifyLater({ type: 'positive', message: t('map.savePointDone') })
    emit('saved')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <q-dialog
    :model-value="modelValue"
    persistent
    @update:model-value="(value) => emit('update:modelValue', value)"
  >
    <q-card class="q-pa-md" style="min-width: min(320px, 92vw); max-width: 480px">
      <q-card-section class="text-h6">{{ t('map.savePointTitle') }}</q-card-section>
      <q-card-section class="q-gutter-sm">
        <p class="text-body2 q-mb-none">{{ t('map.savePointHint') }}</p>
        <p class="text-caption text-grey-8 q-mb-none" data-testid="save-point-coords">
          {{ t('map.savePointCoords', { coords: coords() }) }}
        </p>
        <q-input
          v-model="name"
          name="point-name"
          data-testid="save-point-name"
          outlined
          autocomplete="off"
          :label="t('map.savePointName')"
          maxlength="120"
        />
        <q-input
          v-model="note"
          name="point-note"
          data-testid="save-point-note"
          type="textarea"
          outlined
          autogrow
          :label="t('map.savePointNote')"
          maxlength="500"
        />
      </q-card-section>
      <q-card-actions align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn
          color="primary"
          no-caps
          icon="mdi-content-save"
          data-testid="save-point-submit"
          :disable="!name.trim() || !pilgrimageId"
          :loading="saving"
          :label="t('common.save')"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
