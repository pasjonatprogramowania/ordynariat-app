<script setup lang="ts">
/**
 * Wybór pielgrzymki - ten sam wzorzec w aplikacji pielgrzyma i w panelu.
 * Lista opcji jest sterowana z zewnątrz; komponent nie czyta store'ów.
 */
import { QSelect } from 'quasar'

defineProps<{
  modelValue: string
  options: Array<{ label: string; value: string }>
  ariaLabel?: string
  disabled?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()
</script>

<template>
  <QSelect
    :model-value="modelValue"
    :options="options"
    :aria-label="ariaLabel"
    :disable="disabled"
    emit-value
    map-options
    dense
    options-dense
    borderless
    @update:model-value="(value) => emit('update:modelValue', String(value))"
  />
</template>
