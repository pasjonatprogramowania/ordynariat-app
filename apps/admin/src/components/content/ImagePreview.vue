<script setup lang="ts">
/**
 * Miniatura zdjęcia z powiększeniem w lightboxie.
 *
 * Brak adresu lub adres inny niż http(s) renderuje spokojny placeholder
 * zamiast zepsutego obrazka. Kliknięcie otwiera `vue-easy-lightbox`;
 * obrazek jest ograniczony do 92% szerokości i 82% wysokości ekranu,
 * więc przycisk zamknięcia pozostaje widoczny.
 */
import { computed, ref } from 'vue'
import VueEasyLightbox from 'vue-easy-lightbox'

const props = withDefaults(
  defineProps<{
    src?: string
    alt?: string
    height?: number
    contain?: boolean
  }>(),
  { src: '', alt: '', height: 160, contain: false },
)

const lightboxOpen = ref(false)

const validSrc = computed(() => {
  const value = props.src.trim()
  if (!value) return ''
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? value : ''
  } catch {
    return ''
  }
})

const ariaLabel = computed(() => (props.alt ? `Powiększ zdjęcie: ${props.alt}` : 'Powiększ zdjęcie'))

const lightboxImages = computed(() => [
  { src: validSrc.value, title: props.alt, alt: props.alt || 'Zdjęcie' },
])

const open = (): void => {
  if (validSrc.value) lightboxOpen.value = true
}
</script>

<template>
  <div class="image-preview">
    <button v-if="validSrc" type="button" class="image-preview__button" :aria-label="ariaLabel" @click="open">
      <q-img
        :src="validSrc"
        :alt="alt || 'Zdjęcie'"
        :height="`${height}px`"
        :fit="contain ? 'contain' : 'cover'"
        class="image-preview__image"
      >
        <template #error>
          <div class="image-preview__placeholder" style="height: 100%">
            <q-icon name="mdi-image-off-outline" size="28px" />
            <span>Nie udało się wczytać zdjęcia</span>
          </div>
        </template>
      </q-img>
    </button>

    <div
      v-else
      class="image-preview__placeholder"
      :style="{ height: `${height}px` }"
      role="img"
      aria-label="Brak zdjęcia"
    >
      <q-icon name="mdi-image-off-outline" size="28px" />
      <span>Brak zdjęcia</span>
    </div>

    <VueEasyLightbox
      :visible="lightboxOpen"
      :imgs="lightboxImages"
      :index="0"
      teleport="body"
      @hide="lightboxOpen = false"
    />
  </div>
</template>

<style scoped>
.image-preview__button {
  display: block;
  width: 100%;
  min-height: 44px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  overflow: hidden;
  background: none;
  cursor: zoom-in;
}

.image-preview__button:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
}

.image-preview__image {
  border-radius: 12px;
  overflow: hidden;
}

.image-preview__placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 12px;
  background: rgba(0, 0, 0, 0.06);
  color: var(--q-primary);
  font-size: 0.875rem;
  text-align: center;
  padding: 8px;
}

body.body--dark .image-preview__placeholder {
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.75);
}
</style>

<style>
/* Lightbox renderuje własny DOM poza zakresem scoped - ograniczamy obrazek globalnie. */
.vel-img {
  max-width: 92vw !important;
  max-height: 82vh !important;
  object-fit: contain;
}

.vel-btns-wrapper .btn__close {
  z-index: 2;
}
</style>
