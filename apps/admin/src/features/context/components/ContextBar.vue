<script setup lang="ts">
/**
 * Pasek kontekstu w nagłówku panelu - organizator zawsze widzi, na której
 * pielgrzymce pracuje. Widoczny na każdym ekranie po zalogowaniu (E3-03).
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { PilgrimageSwitcher } from '@ordynariat/ui'
import { useAdminContextStore } from '@/stores/adminContext'

const { t } = useI18n()
const context = useAdminContextStore()

const options = computed(() => context.available.map((p) => ({ label: p.name, value: p.id })))
const dates = computed(() => {
  const active = context.active
  return active ? `${formatDate(active.startDate)} - ${formatDate(active.endDate)}` : ''
})

const formatDate = (value: string): string => {
  const [year, month, day] = value.split('-')
  return year && month && day ? `${day}.${month}.${year}` : value
}
</script>

<template>
  <div v-if="context.hasContext" class="row items-center q-gutter-md" data-testid="admin-context-bar">
    <div class="column">
      <span class="text-caption text-grey-8">{{ t('context.label') }}</span>
      <span class="text-body2" data-testid="admin-context-name">
        {{ context.active?.name ?? t('context.missing') }}
      </span>
    </div>
    <span v-if="dates" class="text-caption text-grey-8">{{ dates }}</span>
    <PilgrimageSwitcher
      :model-value="context.activeId"
      :options="options"
      :aria-label="t('context.change')"
      data-testid="admin-context-change"
      style="min-width: 180px; max-width: 240px"
      @update:model-value="context.select"
    />
  </div>
</template>
