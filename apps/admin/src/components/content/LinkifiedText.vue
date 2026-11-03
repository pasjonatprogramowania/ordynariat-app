<script setup lang="ts">
/**
 * Tekst z automatycznie rozpoznanymi adresami http(s).
 *
 * Nie używa `v-html`: każdy fragment jest osobnym węzłem tekstowym, więc
 * treść zawsze przechodzi przez escapowanie Vue (ochrona przed XSS).
 */
import { computed } from 'vue'
import { find } from 'linkifyjs'

const props = defineProps<{ text: string }>()

interface TextSegment {
  text: string
  href?: string
}

const segments = computed<TextSegment[]>(() => {
  const value = props.text ?? ''
  if (!value) return []

  const links = find(value, 'url').filter((token) => /^https?:\/\//i.test(token.href))
  if (links.length === 0) return [{ text: value }]

  const result: TextSegment[] = []
  let cursor = 0
  for (const link of links) {
    if (link.start > cursor) result.push({ text: value.slice(cursor, link.start) })
    result.push({ text: value.slice(link.start, link.end), href: link.href })
    cursor = link.end
  }
  if (cursor < value.length) result.push({ text: value.slice(cursor) })
  return result
})
</script>

<template>
  <span class="linkified-text">
    <template v-for="(segment, index) in segments" :key="index">
      <a
        v-if="segment.href"
        :href="segment.href"
        target="_blank"
        rel="noopener noreferrer"
        class="linkified-text__link"
        >{{ segment.text }}</a
      >
      <template v-else>{{ segment.text }}</template>
    </template>
  </span>
</template>

<style scoped>
.linkified-text {
  overflow-wrap: anywhere;
}

.linkified-text__link {
  color: var(--q-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.linkified-text__link:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
  border-radius: 4px;
}

body.body--dark .linkified-text__link {
  color: var(--q-accent);
}
</style>
