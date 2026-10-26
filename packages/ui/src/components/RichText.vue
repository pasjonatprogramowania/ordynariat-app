<script setup lang="ts">
/**
 * Jedyne miejsce w repozytorium, które używa `v-html` (R-07).
 * Wejście jest zawsze sanityzowane przez `sanitizeRichText`.
 */
import { computed } from 'vue'
import { sanitizeRichText } from '../utils/sanitizeHtml.js'

const props = defineProps<{ html: string }>()

const safeHtml = computed(() => sanitizeRichText(props.html))
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- wynik sanitizeRichText, jedyny dozwolony wyjątek -->
  <div class="utd-rich-text" v-html="safeHtml" />
</template>
