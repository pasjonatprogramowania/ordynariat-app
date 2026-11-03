<script setup lang="ts">
/**
 * Pasek kontekstu w nagłówku panelu - organizator zawsze widzi, na której
 * pielgrzymce pracuje. Widoczny na każdym ekranie po zalogowaniu (E3-03).
 * Wybór pielgrzymki otwiera czytelny popup z listą, datami i statusem.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAdminContextStore } from '@/stores/adminContext'
import { formatDayMonthYear as formatDate } from '@/utils/dates'
import PilgrimagePickerDialog from './PilgrimagePickerDialog.vue'

const { t } = useI18n()
const context = useAdminContextStore()

const pickerOpen = ref(false)

const dates = computed(() => {
  const active = context.active
  return active ? `${formatDate(active.startDate)} - ${formatDate(active.endDate)}` : ''
})

const choose = (id: string): void => {
  context.select(id)
}
</script>

<template>
  <div class="q-pa-md" data-testid="admin-context-bar">
    <span class="text-caption text-grey-7">{{ t('context.label') }}</span>
    <p class="text-body2 text-weight-medium q-mt-xs q-mb-none" data-testid="admin-context-name">
      {{ context.active?.name ?? t('context.missing') }}
    </p>
    <p v-if="dates" class="text-caption text-grey-7 q-mt-xs q-mb-sm">{{ dates }}</p>

    <q-btn
      outline
      no-caps
      color="primary"
      icon="mdi-swap-horizontal"
      :label="context.hasContext ? t('context.change') : t('context.choose')"
      class="full-width q-mt-sm"
      data-testid="admin-context-change"
      @click="pickerOpen = true"
    />

    <PilgrimagePickerDialog
      v-model="pickerOpen"
      :pilgrimages="context.available"
      :active-id="context.activeId"
      @select="choose"
    />
  </div>
</template>
