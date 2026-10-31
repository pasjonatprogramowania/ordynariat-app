<script setup lang="ts">
/**
 * Pasek kontekstu w nagłówku panelu - organizator zawsze widzi, na której
 * pielgrzymce pracuje. Widoczny na każdym ekranie po zalogowaniu (E3-03).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { PilgrimageSwitcher } from '@ordynariat/ui'
import { useAdminContextStore } from '@/stores/adminContext'
import { formatDayMonthYear as formatDate } from '@/utils/dates'

const { t } = useI18n()
const context = useAdminContextStore()

const options = computed(() => context.available.map((p) => ({ label: p.name, value: p.id })))
const dates = computed(() => {
  const active = context.active
  return active ? `${formatDate(active.startDate)} - ${formatDate(active.endDate)}` : ''
})
</script>

<template>
  <div v-if="context.hasContext" class="q-pa-md" data-testid="admin-context-bar">
    <span class="text-caption text-grey-7">{{ t('context.label') }}</span>
    <p class="text-body2 text-weight-medium q-mt-xs q-mb-none" data-testid="admin-context-name">
      {{ context.active?.name ?? t('context.missing') }}
    </p>
    <p v-if="dates" class="text-caption text-grey-7 q-mt-xs q-mb-sm">{{ dates }}</p>
    <PilgrimageSwitcher
      :model-value="context.activeId"
      :options="options"
      :aria-label="t('context.change')"
      data-testid="admin-context-change"
      class="full-width q-mt-sm"
      @update:model-value="context.select"
    />
  </div>
</template>
