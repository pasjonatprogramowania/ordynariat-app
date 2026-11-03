<script setup lang="ts">
/** Popup wyboru pielgrzymki - czytelna lista z datami i statusem. */
import { useI18n } from 'vue-i18n'
import type { Pilgrimage } from '@ordynariat/shared'
import { formatDayMonthYear as formatDate } from '@/utils/dates'

defineProps<{
  modelValue: boolean
  pilgrimages: Pilgrimage[]
  activeId: string | null
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'select', id: string): void
}>()

const { t } = useI18n()

const close = (): void => emit('update:modelValue', false)

const choose = (id: string): void => {
  emit('select', id)
  close()
}
</script>

<template>
  <q-dialog :model-value="modelValue" @update:model-value="emit('update:modelValue', $event)">
    <q-card class="admin-dialog-card pilgrimage-picker">
      <q-card-section class="row items-center justify-between">
        <div class="text-h6">{{ t('context.choose') }}</div>
        <q-btn flat round icon="mdi-close" :aria-label="t('common.close')" @click="close" />
      </q-card-section>

      <q-card-section class="admin-dialog-body q-pt-none">
        <q-list v-if="pilgrimages.length" separator>
          <q-item
            v-for="pilgrimage in pilgrimages"
            :key="pilgrimage.id"
            clickable
            :active="pilgrimage.id === activeId"
            :data-testid="`pilgrimage-picker-${pilgrimage.id}`"
            @click="choose(pilgrimage.id)"
          >
            <q-item-section avatar>
              <q-icon
                :name="pilgrimage.id === activeId ? 'mdi-check-circle' : 'mdi-flag-variant'"
                :color="pilgrimage.id === activeId ? 'positive' : 'primary'"
              />
            </q-item-section>
            <q-item-section>
              <q-item-label>{{ pilgrimage.name }}</q-item-label>
              <q-item-label caption>
                {{ formatDate(pilgrimage.startDate) }} - {{ formatDate(pilgrimage.endDate) }}
              </q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-badge :color="pilgrimage.status === 'published' ? 'positive' : 'grey-6'">
                {{ t(`pilgrimages.statusLabel.${pilgrimage.status}`) }}
              </q-badge>
            </q-item-section>
          </q-item>
        </q-list>
        <p v-else class="text-body2 text-grey-7 q-ma-none">{{ t('pilgrimages.empty') }}</p>
      </q-card-section>
    </q-card>
  </q-dialog>
</template>

<style scoped>
.pilgrimage-picker {
  width: min(560px, 94vw);
}
</style>
