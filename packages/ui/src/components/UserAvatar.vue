<script setup lang="ts">
/**
 * Stały awatar użytkownika generowany lokalnie z `uid` (issue #370). Bez v-html, bez sieci,
 * bez akcji zmiany. `decorative` = obok imienia, więc czytnik czyta tylko imię.
 */
import { getAvatarDataUri } from '@ordynariat/shared'
import { QAvatar } from 'quasar'
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    uid: string
    /** Jawny wymiar (np. `40px`): stały rozmiar = brak przesunięć układu. */
    size?: string
    /** Imię do `alt`, gdy awatar stoi sam. */
    name?: string
    /** Awatar obok imienia: ukryty przed czytnikiem, `alt` pusty. */
    decorative?: boolean
  }>(),
  { size: '40px', name: '', decorative: false },
)

const src = computed(() => getAvatarDataUri(props.uid))
const alt = computed(() => {
  if (props.decorative) return ''
  return props.name ? `Awatar: ${props.name}` : 'Awatar'
})
</script>

<template>
  <QAvatar :size="size" class="user-avatar" :aria-hidden="decorative ? 'true' : undefined">
    <img :src="src" :alt="alt" draggable="false" />
  </QAvatar>
</template>
