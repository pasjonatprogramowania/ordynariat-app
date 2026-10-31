<script setup lang="ts">
/**
 * Miejsce na moduł panelu, którego funkcje powstają w Z-12.
 * Trasa i nawigacja są gotowe wcześniej, żeby guard i kontekst działały spójnie.
 */
import { useI18n } from 'vue-i18n'
import { QPage } from 'quasar'
import EmptyState from '@ordynariat/ui/EmptyState.vue'

const { t } = useI18n()
</script>

<template>
  <QPage padding data-testid="admin-module-placeholder">
    <EmptyState
      icon="mdi-progress-wrench"
      :title="t('common.modulePending')"
      :description="t('common.modulePendingHint')"
    />
  </QPage>
</template>
