<script lang="ts">
/** Adresy powiązane z treścią (zdjęcie, plik, link zewnętrzny). */
export interface MediaLinks {
  imageUrl?: string
  fileUrl?: string
  linkUrl?: string
  linkTitle?: string
}

/** Rodzaj załącznika - zdjęcie albo dokument. */
export type AttachmentKind = 'image' | 'document'

/** Filtr `accept` dla QFile - ten sam zestaw co w migracji (ADR-0038 / E11-12, bez SVG). */
export const ATTACHMENT_ACCEPT: Record<AttachmentKind, string> = {
  image: 'image/jpeg,image/png,image/webp,image/gif',
  document:
    '.pdf,.doc,.docx,.odt,.rtf,.txt,.csv,.xls,.xlsx,.ppt,.pptx,.png,.jpg,.jpeg,.webp,.gif,.bmp,.avif,.heic,.heif,.mp3,.wav,.ogg,.m4a,.aac,.flac,.mp4,.webm,.mov,.m4v,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif,image/heic,image/heif,audio/*,video/*',
}

/** Ograniczony filtr `accept` dla aktualności (`news.file` w PocketBase). */
export const NEWS_ATTACHMENT_ACCEPT: Record<AttachmentKind, string> = {
  image: ATTACHMENT_ACCEPT.image,
  document:
    '.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}

/** Limit rozmiaru: zdjęcie 5 MB, dokumenty 50 MB, załącznik aktualności 20 MB. */
export const ATTACHMENT_MAX_BYTES: Record<AttachmentKind, number> = {
  image: 5 * 1024 * 1024,
  document: 50 * 1024 * 1024,
}
const NEWS_FILE_MAX_BYTES = 20 * 1024 * 1024

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif']
const NEWS_DOCUMENT_EXTENSIONS = ['pdf', 'doc', 'docx']
const NEWS_DOCUMENT_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]
const DOCUMENT_EXTENSIONS = [
  'pdf',
  'doc',
  'docx',
  'odt',
  'rtf',
  'txt',
  'csv',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'avif',
  'heic',
  'heif',
  'mp3',
  'wav',
  'ogg',
  'm4a',
  'aac',
  'flac',
  'mp4',
  'webm',
  'mov',
  'm4v',
]
const DOCUMENT_TYPES = [
  ...NEWS_DOCUMENT_TYPES,
  'application/vnd.oasis.opendocument.text',
  'application/rtf',
  'text/plain',
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]

const extensionOf = (name: string): string => name.split('.').pop()?.toLowerCase() ?? ''
const isSvgFile = (file: File): boolean =>
  file.type.toLowerCase() === 'image/svg+xml' || extensionOf(file.name) === 'svg'

/**
 * Walidacja pliku przed wysyłką. Zwraca klucz i18n błędu
 * (`news.*` albo `documents.*`) albo `null`, gdy plik jest poprawny.
 * Odrzuca SVG (XSS) oraz pilnuje mniejszych limitów kolekcji `news`.
 */
export const attachmentError = (
  file: File,
  kind: AttachmentKind,
  scope: 'news' | 'documents' = 'news',
): string | null => {
  const maxBytes = kind === 'document' && scope === 'news' ? NEWS_FILE_MAX_BYTES : ATTACHMENT_MAX_BYTES[kind]
  if (file.size > maxBytes) {
    return kind === 'image' ? `${scope}.imageTooBig` : `${scope}.fileTooBig`
  }
  if (isSvgFile(file)) {
    return kind === 'image' ? `${scope}.imageBadType` : `${scope}.fileBadType`
  }
  const ext = extensionOf(file.name)
  // Niektóre WebView oddają pliki z pustym `file.type` - wtedy typ
  // rozpoznajemy po rozszerzeniu.
  let typeOk = false
  if (kind === 'image') {
    typeOk = IMAGE_TYPES.includes(file.type) || IMAGE_EXTENSIONS.includes(ext)
  } else if (scope === 'news') {
    typeOk = NEWS_DOCUMENT_TYPES.includes(file.type) || NEWS_DOCUMENT_EXTENSIONS.includes(ext)
  } else {
    typeOk =
      DOCUMENT_TYPES.includes(file.type) ||
      file.type.startsWith('image/') ||
      file.type.startsWith('audio/') ||
      file.type.startsWith('video/') ||
      DOCUMENT_EXTENSIONS.includes(ext)
  }
  if (!typeOk) return kind === 'image' ? `${scope}.imageBadType` : `${scope}.fileBadType`
  return null
}

/** QFile zwraca jeden plik albo tablicę - bierzemy pierwszy. */
export const firstFile = (value: File | File[] | null): File | null =>
  Array.isArray(value) ? (value[0] ?? null) : value
</script>

<script setup lang="ts">
/**
 * Edytor adresów URL: zdjęcie, plik do pobrania i link zewnętrzny.
 *
 * Pola URL zostają jako fallback dla linków zewnętrznych. Obok nich
 * QFile pozwala wybrać plik z dysku - wysyłkę robi dialog przez
 * `createWithFiles`/`updateWithFiles` (multipart, ADR-0038).
 * Podglądy korzystają z `ImagePreview` i `RichLink`, więc są takie same
 * jak na listach i w kartach szczegółów.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { format } from 'quasar'
import ImagePreview from './ImagePreview.vue'
import RichLink from './RichLink.vue'

const { t } = useI18n()

const props = withDefaults(
  defineProps<{
    modelValue: MediaLinks
    existingImage?: string | null
    existingFile?: string | null
    /** Ukryj inputy URL (zostają pickery z dysku) - np. formularz ogłoszeń. */
    hideUrls?: boolean
    /** Zakres walidacji (`news` ma limit 20 MB i PDF/DOC/DOCX; `documents` 50 MB). */
    scope?: 'news' | 'documents'
  }>(),
  { scope: 'news', existingImage: null, existingFile: null },
)
const emit = defineEmits<{ 'update:modelValue': [value: MediaLinks] }>()

const imageFile = defineModel<File | File[] | null>('imageFile', { default: null })
const attachmentFile = defineModel<File | File[] | null>('attachmentFile', { default: null })

/** Alias dla szablonu - szablon widzi tylko wiązania `setup` (ADR-0014: jawność). */
const accept = computed(() => (props.scope === 'documents' ? ATTACHMENT_ACCEPT : NEWS_ATTACHMENT_ACCEPT))

const imageError = ref('')
const fileError = ref('')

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

/** Nazwa i rozmiar wybranego pliku - czytelne dla osoby nietechnicznej. */
const fileLabel = (file: File | File[] | null): string => {
  const single = firstFile(file)
  if (!single) return ''
  return `${single.name} (${format.humanStorageSize(single.size)})`
}

const patch = (field: MediaField, value: string | number | null): void => {
  const next: MediaLinks = { ...props.modelValue }
  if (value === null) {
    delete next[field]
  } else {
    next[field] = String(value)
  }
  emit('update:modelValue', next)
}

const onImagePicked = (value: File | File[] | null): void => {
  const single = firstFile(value)
  imageError.value = single ? (attachmentError(single, 'image', props.scope) ?? '') : ''
  if (imageError.value) imageFile.value = null
}

const onFilePicked = (value: File | File[] | null): void => {
  const single = firstFile(value)
  fileError.value = single ? (attachmentError(single, 'document', props.scope) ?? '') : ''
  if (fileError.value) attachmentFile.value = null
}
</script>

<template>
  <div class="media-links-editor">
    <div class="admin-form">
      <q-input
        v-if="!hideUrls"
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
      <q-file
        v-model="imageFile"
        :label="t('news.imagePick')"
        outlined
        stack-label
        clearable
        :accept="accept.image"
        :error="Boolean(imageError)"
        :error-message="imageError ? t(imageError) : ''"
        data-testid="media-image-file"
        @update:model-value="onImagePicked"
      >
        <template #prepend>
          <q-icon name="mdi-image-plus" />
        </template>
      </q-file>
      <p v-if="fileLabel(imageFile)" class="text-caption text-grey-7" data-testid="media-image-name">
        {{ fileLabel(imageFile) }}
      </p>
      <p v-else-if="existingImage" class="text-caption text-grey-7">
        {{ t('news.storedFile') }}: {{ existingImage }}
      </p>
      <q-input
        v-if="!hideUrls"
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
      <q-file
        v-model="attachmentFile"
        :label="t('news.filePick')"
        outlined
        stack-label
        clearable
        :accept="accept.document"
        :error="Boolean(fileError)"
        :error-message="fileError ? t(fileError) : ''"
        data-testid="media-attachment-file"
        @update:model-value="onFilePicked"
      >
        <template #prepend>
          <q-icon name="mdi-file-upload" />
        </template>
      </q-file>
      <p
        v-if="fileLabel(attachmentFile)"
        class="text-caption text-grey-7"
        data-testid="media-attachment-name"
      >
        {{ fileLabel(attachmentFile) }}
      </p>
      <p v-else-if="existingFile" class="text-caption text-grey-7">
        {{ t('news.storedFile') }}: {{ existingFile }}
      </p>
      <q-input
        v-if="!hideUrls"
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
        v-if="!hideUrls"
        :model-value="modelValue.linkTitle"
        label="Tytuł linku"
        outlined
        stack-label
        clearable
        autocomplete="off"
        @update:model-value="patch('linkTitle', $event)"
      />
    </div>

    <div v-if="!hideUrls && imageUrl" class="q-mt-md">
      <ImagePreview :src="imageUrl" alt="Podgląd zdjęcia" :height="140" />
    </div>

    <div v-if="!hideUrls && linkUrl" class="q-mt-md">
      <RichLink :url="linkUrl" :title="modelValue.linkTitle" />
    </div>

    <div v-if="!hideUrls && fileUrl" class="q-mt-md">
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
