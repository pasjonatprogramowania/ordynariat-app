<script setup lang="ts">
/**
 * Przełącznik trybu widoku panelu: edycja albo podgląd uczestnika (issue #337).
 * Widoczny w nagłówku każdego ekranu roboczego, więc organizator nie zgubi trybu.
 */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { QBtn } from 'quasar'
import type { AdminViewMode } from '@/stores/viewMode'

const props = defineProps<{ modelValue: AdminViewMode }>()

const emit = defineEmits<{ 'update:modelValue': [value: AdminViewMode] }>()

const { t } = useI18n()

const editBtnRef = ref()
const previewBtnRef = ref()

const select = (mode: AdminViewMode): void => {
  emit('update:modelValue', mode)
}

const onKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'ArrowRight' || event.key === 'End') {
    event.preventDefault()
    select('preview')
    previewBtnRef.value?.$el?.focus?.()
    return
  }
  if (event.key === 'ArrowLeft' || event.key === 'Home') {
    event.preventDefault()
    select('edit')
    editBtnRef.value?.$el?.focus?.()
  }
}
</script>

<template>
  <div
    class="utd-view-mode-toggle"
    role="group"
    :aria-label="t('viewMode.label')"
    :title="t('viewMode.hint')"
    data-testid="admin-view-mode-toggle"
    @keydown="onKeydown"
  >
    <QBtn
      ref="editBtnRef"
      type="button"
      flat
      no-caps
      unelevated
      icon="mdi-pencil-outline"
      :label="t('viewMode.edit')"
      :aria-pressed="props.modelValue === 'edit'"
      :class="[
        'utd-view-mode-toggle__btn',
        { 'utd-view-mode-toggle__btn--active': props.modelValue === 'edit' },
      ]"
      data-testid="admin-view-mode-edit"
      @click="select('edit')"
    />
    <QBtn
      ref="previewBtnRef"
      type="button"
      flat
      no-caps
      unelevated
      icon="mdi-eye-outline"
      :label="t('viewMode.preview')"
      :aria-pressed="props.modelValue === 'preview'"
      :class="[
        'utd-view-mode-toggle__btn',
        { 'utd-view-mode-toggle__btn--active': props.modelValue === 'preview' },
      ]"
      data-testid="admin-view-mode-preview"
      @click="select('preview')"
    />
  </div>
</template>

<style scoped>
.utd-view-mode-toggle {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 12px;
  background: var(--q-surface);
  border: 1px solid var(--q-border);
  flex-shrink: 0;
}

.utd-view-mode-toggle__btn {
  min-width: 44px;
  min-height: 44px;
  padding: 0 12px;
  border-radius: 10px;
  background: transparent;
  color: var(--q-text-secondary);
  font-weight: 500;
}

.utd-view-mode-toggle__btn--active {
  background: var(--q-primary);
  color: var(--q-chat-bubble-out-text);
  font-weight: 600;
}

@media (max-width: 420px) {
  .utd-view-mode-toggle__btn {
    padding: 0 8px;
    font-size: var(--fs-sm);
  }
}
</style>
