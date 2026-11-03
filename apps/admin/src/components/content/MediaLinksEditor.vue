<script lang="ts">
/** Adresy powiązane z treścią (zdjęcie, plik, link zewnętrzny). */
export interface MediaLinks {
  imageUrl?: string
  fileUrl?: string
  linkUrl?: string
  linkTitle?: string
}
</script>

<script setup lang="ts">
/**
 * Edytor adresów URL: zdjęcie, plik do pobrania i link zewnętrzny.
 *
 * Komponent nie wysyła plików - przyjmuje wyłącznie gotowe adresy http(s).
 * Podglądy korzystają z `ImagePreview` i `RichLink`, więc są takie same
 * jak na listach i w kartach szczegółów.
 */
import { computed } from 'vue'
import ImagePreview from './ImagePreview.vue'
import RichLink from './RichLink.vue'

const props = defineProps<{ modelValue: MediaLinks }>()
const emit = defineEmits<{ 'update:modelValue': [value: MediaLinks] }>()

type MediaField = keyof MediaLinks

const validHttpUrl = (value?: string): string => {
  const candidate = value?.trim() ?? ''
  if (!candidate) return ''
  try {
    const parsed = new URL(candidate)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? candidate : ''
  } catch {
    return ''
  }
}

const imageUrl = computed(() => validHttpUrl(props.modelValue.imageUrl))
const fileUrl = computed(() => validHttpUrl(props.modelValue.fileUrl))
const linkUrl = computed(() => validHttpUrl(props.modelValue.linkUrl))

const patch = (field: MediaField, value: string | number | null): void => {
  const next: MediaLinks = { ...props.modelValue }
  if (value === null) {
    delete next[field]
  } else {
    next[field] = String(value)
  }
  emit('update:modelValue', next)
}
</script>

<template>
  <div class="media-links-editor">
    <div class="admin-form">
      <q-input
        :model-value="modelValue.imageUrl"
        label="Zdjęcie (URL)"
        outlined
        stack-label
        clearable
        type="url"
        inputmode="url"
        autocomplete="off"
        @update:model-value="patch('imageUrl', $event)"
      />
      <q-input
        :model-value="modelValue.fileUrl"
        label="Plik (URL)"
        outlined
        stack-label
        clearable
        type="url"
        inputmode="url"
        autocomplete="off"
        @update:model-value="patch('fileUrl', $event)"
      />
      <q-input
        :model-value="modelValue.linkUrl"
        label="Link (URL)"
        outlined
        stack-label
        clearable
        type="url"
        inputmode="url"
        autocomplete="off"
        @update:model-value="patch('linkUrl', $event)"
      />
      <q-input
        :model-value="modelValue.linkTitle"
        label="Tytuł linku"
        outlined
        stack-label
        clearable
        autocomplete="off"
        @update:model-value="patch('linkTitle', $event)"
      />
    </div>

    <div v-if="imageUrl" class="q-mt-md">
      <ImagePreview :src="imageUrl" alt="Podgląd zdjęcia" :height="140" />
    </div>

    <div v-if="linkUrl" class="q-mt-md">
      <RichLink :url="linkUrl" :title="modelValue.linkTitle" />
    </div>

    <div v-if="fileUrl" class="q-mt-md">
      <a class="media-links-editor__file" :href="fileUrl" target="_blank" rel="noopener noreferrer" download>
        <q-icon name="mdi-download" size="20px" />
        <span class="media-links-editor__file-url">{{ fileUrl }}</span>
      </a>
    </div>
  </div>
</template>

<style scoped>
.media-links-editor__file {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 10px 12px;
  border: 1px solid rgba(0, 0, 0, 0.12);
  border-radius: 12px;
  color: inherit;
  text-decoration: none;
  background: rgba(0, 0, 0, 0.03);
}

.media-links-editor__file:hover {
  background: rgba(0, 0, 0, 0.07);
}

.media-links-editor__file:focus-visible {
  outline: 2px solid var(--q-primary);
  outline-offset: 2px;
}

.media-links-editor__file-url {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
}

body.body--dark .media-links-editor__file {
  border-color: rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.06);
}
</style>
