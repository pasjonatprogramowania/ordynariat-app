<script setup lang="ts">
/**
 * Miejsce na moduł panelu, którego funkcje powstają w Z-12.
 * Trasa i nawigacja są gotowe wcześniej, żeby guard i kontekst działały spójnie.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { QPage } from 'quasar'
import EmptyState from '@ordynariat/ui/EmptyState.vue'

const { t } = useI18n()
const route = useRoute()

const title = computed(() => {
  const key = route.meta.titleKey
  return typeof key === 'string' ? t(key) : t('common.appTitle')
})
</script>

<template>
  <QPage padding data-testid="admin-module-placeholder">
    <h1 class="text-h5 q-mb-md">{{ title }}</h1>
    <EmptyState
      icon="mdi-progress-wrench"
      :title="t('common.modulePending')"
      :description="t('common.modulePendingHint')"
    />
  </QPage>
</template>
