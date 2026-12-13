<script setup lang="ts">
/**
 * Przełącznik trybu widoku panelu: edycja albo podgląd uczestnika (issue #337).
 * Widoczny w nagłówku każdego ekranu roboczego, więc organizator nie zgubi trybu.
 * Przycisk pokazuje AKTUALNY tryb (np. „Podgląd” w podglądzie), a nie docelowy.
 */
import { useI18n } from 'vue-i18n'
import { QBtn } from 'quasar'
import type { AdminViewMode } from '@/stores/viewMode'

const props = defineProps<{ modelValue: AdminViewMode }>()

const emit = defineEmits<{ 'update:modelValue': [value: AdminViewMode] }>()

const { t } = useI18n()

const select = (mode: AdminViewMode): void => {
  emit('update:modelValue', mode)
}

const onKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'ArrowRight' || event.key === 'End') {
    event.preventDefault()
    select('preview')
    return
  }
  if (event.key === 'ArrowLeft' || event.key === 'Home') {
    event.preventDefault()
    select('edit')
  }
}
</script>

<template>
  <div
    class="vm-action"
    role="group"
    :aria-label="t('viewMode.label')"
    :title="t('viewMode.hint')"
    data-testid="admin-view-mode-toggle"
    @keydown="onKeydown"
  >
    <QBtn
      type="button"
      flat
      no-caps
      unelevated
      class="vm-action__btn"
      :icon="props.modelValue === 'preview' ? 'mdi-eye-outline' : 'mdi-pencil-outline'"
      :label="props.modelValue === 'preview' ? t('viewMode.preview') : t('viewMode.edit')"
      :aria-pressed="props.modelValue === 'preview'"
      data-testid="admin-view-mode-switch"
      @click="select(props.modelValue === 'edit' ? 'preview' : 'edit')"
    />
  </div>
</template>

<style scoped>
.vm-action {
  display: inline-flex;
  flex-shrink: 0;
}

.vm-action__btn {
  min-width: 44px;
  min-height: 44px;
  padding: 0 16px;
  border-radius: 12px;
  background: var(--q-primary);
  color: var(--q-chat-bubble-out-text);
  font-size: var(--fs-md);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.14);
  cursor: pointer;
  transition:
    transform 0.2s cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 0.2s;
}

.vm-action__btn:hover {
  transform: translateY(-1px);
}

.vm-action__btn:active {
  transform: translateY(1px);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

.vm-action__btn:focus-visible {
  outline: 2px solid var(--q-info);
  outline-offset: 2px;
}
</style>
