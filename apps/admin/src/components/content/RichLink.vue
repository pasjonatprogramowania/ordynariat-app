<script setup lang="ts">
/**
 * Karta linku zewnętrznego: domena, tytuł i ikona otwarcia w nowej karcie.
 *
 * Adres jest walidowany lokalnie (linkifyjs + URL), bez pobierania metadanych
 * z sieci - podgląd działa offline i nie wysyła adresu do osób trzecich.
 */
import { computed } from 'vue'
import { find } from 'linkifyjs'

const props = defineProps<{ url?: string; title?: string }>()

interface LinkTarget {
  href: string
  domain: string
}

const target = computed<LinkTarget | null>(() => {
  const value = props.url?.trim() ?? ''
  if (!value) return null

  const matches = find(value, 'url')
  const token = matches[0]
  // Tylko cały tekst jest linkiem - zdanie z adresem w środku nie jest kartą.
  if (!token || token.start !== 0 || token.end !== value.length) return null

  try {
    const parsed = new URL(token.href)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return { href: parsed.href, domain: parsed.hostname.replace(/^www\./i, '') }
  } catch {
    return null
  }
})

const label = computed(() => props.title?.trim() || props.url?.trim() || '')
</script>

<template>
  <a v-if="target" class="rich-link" :href="target.href" target="_blank" rel="noopener noreferrer">
    <q-icon name="mdi-link-variant" size="22px" class="rich-link__icon" />
    <span class="rich-link__body">
      <span class="rich-link__title">{{ label }}</span>
      <span class="rich-link__domain">{{ target.domain }}</span>
    </span>
    <q-icon name="mdi-open-in-new" size="18px" class="rich-link__external" />
  </a>
</template>

<style scoped>
.rich-link {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 56px;
  padding: 12px 14px;
  border: 1px solid rgba(0, 0, 0, 0.12);
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.03);
  color: inherit;
  text-decoration: none;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;
}

.rich-link:hover {
  background: rgba(0, 0, 0, 0.07);
  border-color: rgba(0, 0, 0, 0.2);
}

.rich-link:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
}

.rich-link__body {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1 1 auto;
}

.rich-link__title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.rich-link__domain {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-xs);
  opacity: 0.7;
}

.rich-link__icon,
.rich-link__external {
  flex: 0 0 auto;
}

body.body--dark .rich-link {
  border-color: rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.06);
}

body.body--dark .rich-link:hover {
  background: rgba(255, 255, 255, 0.1);
  border-color: rgba(255, 255, 255, 0.3);
}
</style>
