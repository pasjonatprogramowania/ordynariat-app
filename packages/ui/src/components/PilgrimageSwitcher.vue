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
  /** Jasny tekst - gdy kontrolka stoi na ciemnym tle (nagłówek). */
  dark?: boolean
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
    :dark="dark"
    emit-value
    map-options
    outlined
    @update:model-value="(value) => emit('update:modelValue', String(value))"
  />
</template>
