<script setup lang="ts">
/**
 * Wybór koloru grupy z palety (E3-07).
 * Tylko kolory z GROUP_COLORS - lista jest zamknięta ze względu na kontrast.
 * Zwykłe <button> z inline style, bo q-btn--outline wymusza przezroczyste tło.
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
    <button
      v-for="color in GROUP_COLORS"
      :key="color"
      type="button"
      class="group-color"
      :class="{ 'group-color--active': props.modelValue === color }"
      :style="{ backgroundColor: color }"
      :aria-label="`${t('groups.color')}: ${color}`"
      :aria-pressed="props.modelValue === color"
      :data-testid="testIdFor(color)"
      @click="emit('update:modelValue', color)"
    >
      <q-icon v-if="props.modelValue === color" name="mdi-check" color="white" size="20px" />
    </button>
  </div>
</template>

<style scoped>
.group-color {
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 2px solid rgba(0, 0, 0, 0.25);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
}

.group-color--active {
  border-color: #fff;
  box-shadow: 0 0 0 3px var(--q-primary);
}
</style>
