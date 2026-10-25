<script setup lang="ts">
/**
 * Wybór koloru grupy z palety (E3-07).
 * Tylko kolory z GROUP_COLORS - lista jest zamknięta ze względu na kontrast.
 */
import { GROUP_COLORS } from '@ordynariat/shared'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const props = defineProps<{ modelValue?: string }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void }>()

/** Testid bez znaku # (selektory CSS/testowe nie lubią # w atrybucie). */
const testIdFor = (color: string): string => `admin-group-color-${color.replace('#', '')}`
</script>

<template>
  <div class="row q-gutter-sm" role="radiogroup" :aria-label="t('groups.color')">
    <q-btn
      v-for="color in GROUP_COLORS"
      :key="color"
      round
      dense
      :style="{ backgroundColor: color, width: '32px', height: '32px' }"
      :outline="props.modelValue !== color"
      :unelevated="props.modelValue === color"
      :aria-label="`${t('groups.color')}: ${color}`"
      :aria-pressed="props.modelValue === color"
      :data-testid="testIdFor(color)"
      @click="emit('update:modelValue', color)"
    >
      <q-icon v-if="props.modelValue === color" name="mdi-check" color="white" />
    </q-btn>
  </div>
</template>
