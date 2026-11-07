<script setup lang="ts">
/**
 * Dialog przenoszenia treści do innej pielgrzymki (akcje zbiorcze).
 * Sam wybór celu jest jawnym potwierdzeniem — zapis następuje dopiero
 * po kliknięciu Zapisz. Listę bierze z kontekstu panelu.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAdminContextStore } from '@/stores/adminContext'

const props = defineProps<{
  modelValue: boolean
  /** Nadpisanie tytułu (domyślnie bulk.moveTitle). */
  title?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'save', pilgrimageId: string): void
}>()

const { t } = useI18n()
const context = useAdminContextStore()

const target = ref<string | null>(null)

const options = computed(() =>
  context.available.map((pilgrimage) => ({ label: pilgrimage.name, value: pilgrimage.id })),
)

watch(
  () => props.modelValue,
  (open) => {
    if (open) target.value = null
  },
  { immediate: true },
)

const close = (): void => emit('update:modelValue', false)

const save = (): void => {
  if (!target.value) return
  emit('save', target.value)
  close()
}
</script>

<template>
  <q-dialog :model-value="modelValue" data-testid="move-dialog" @update:model-value="close">
    <q-card style="min-width: 320px">
      <q-card-section>
        <div class="text-h6">{{ title ?? t('bulk.moveTitle') }}</div>
        <div class="text-body2 text-grey-7">{{ t('bulk.moveConfirm') }}</div>
      </q-card-section>
      <q-card-section>
        <q-select
          v-model="target"
          :options="options"
          emit-value
          map-options
          :label="t('bulk.moveTitle')"
          data-testid="move-select"
        />
      </q-card-section>
      <q-card-actions align="right">
        <q-btn flat no-caps :label="t('common.cancel')" data-testid="move-cancel" @click="close" />
        <q-btn
          unelevated
          no-caps
          color="primary"
          :label="t('common.save')"
          :disable="!target"
          data-testid="move-save"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
