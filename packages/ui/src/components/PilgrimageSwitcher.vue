<script setup lang="ts">
/**
 * Wybór pielgrzymki - ten sam wzorzec w aplikacji pielgrzyma i w panelu.
 * Lista opcji jest sterowana z zewnątrz; komponent nie czyta store'ów.
 */
import { QSelect } from 'quasar'

defineProps<{
  options: Array<{ label: string; value: string }>
  ariaLabel?: string
  disabled?: boolean
  /** Jasny tekst - gdy kontrolka stoi na ciemnym tle (nagłówek). */
  dark?: boolean
}>()

const model = defineModel<string>({ required: true })
</script>

<template>
  <QSelect
    :model-value="model"
    :options="options"
    :aria-label="ariaLabel"
    :disable="disabled"
    :dark="dark"
    emit-value
    map-options
    outlined
    @update:model-value="(value) => (model = String(value))"
  />
</template>
