<script setup lang="ts">
/**
 * Tekst z podświetlonymi fragmentami frazy (issue #361).
 * Treść wchodzi wyłącznie jako tekst węzła - bez v-html (AGENTS.md § 5, § 8.1).
 * Kolor podświetlenia to ten sam token, którym czat zaznacza wiadomość.
 */
import type { TextSegment } from '@ordynariat/shared'

defineProps<{ segments: TextSegment[] }>()
</script>

<template>
  <span class="utd-highlight">
    <template v-for="segment in segments" :key="`${segment.hit}-${segment.start}`">
      <mark v-if="segment.hit" class="utd-highlight__hit">{{ segment.text }}</mark>
      <template v-else>{{ segment.text }}</template>
    </template>
  </span>
</template>

<style scoped>
.utd-highlight {
  line-height: 1.45;
}

.utd-highlight__hit {
  background: var(--q-chat-chip-active-bg);
  color: var(--q-text);
  border-radius: 4px;
  padding: 0 2px;
}
</style>
