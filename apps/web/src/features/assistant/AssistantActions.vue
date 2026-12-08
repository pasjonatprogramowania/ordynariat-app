<script setup lang="ts">
/** Akcje pod listą rozmowy: wygeneruj ponownie i przewiń na dół (44×44 px, dotyk). */
import { useI18n } from 'vue-i18n'

defineProps<{ showRegenerate: boolean; showScrollBottom: boolean }>()
const emit = defineEmits<{ regenerate: []; bottom: [] }>()
const { t } = useI18n()
</script>

<template>
  <div v-if="showRegenerate || showScrollBottom" class="row items-center">
    <q-btn
      v-if="showRegenerate"
      flat
      no-caps
      icon="mdi-refresh"
      class="assistant-actions__btn"
      :label="t('assistant.regenerate')"
      data-testid="assistant-regenerate"
      @click="emit('regenerate')"
    />
    <q-space />
    <q-btn
      v-if="showScrollBottom"
      round
      unelevated
      icon="mdi-arrow-down"
      class="assistant-actions__btn"
      :aria-label="t('assistant.scrollBottom')"
      data-testid="assistant-scroll-bottom"
      @click="emit('bottom')"
    />
  </div>
</template>

<style scoped>
.assistant-actions__btn {
  min-height: 44px;
  min-width: 44px;
}
</style>
