<script setup lang="ts">
/**
 * Dialog ogłoszenia (aktualności) - tworzenie i edycja.
 *
 * Treść jest czystym tekstem (bez HTML). Załączniki wyłącznie z dysku
 * (pickery plików, ADR-0038) - inputy URL usunięte. Przy tworzeniu dialog
 * ustawia `publishedAt` na teraz i `isPublished: true` (żaden hook serwera
 * tego nie robi - klient wysyła), a autora pobiera z zalogowanego
 * administratora (`useAdminSessionStore`); przy edycji autor, data
 * i flaga publikacji nie są nadpisywane.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { newsFormSchema } from '@ordynariat/shared'
import type { NewsItem } from '@ordynariat/shared'
import { toWebpFile } from '@ordynariat/ui/utils/image'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import MediaLinksEditor, { type MediaLinks, attachmentError, firstFile } from './MediaLinksEditor.vue'

const { t } = useI18n()
const session = useAdminSessionStore()

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  news?: NewsItem | null
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'saved'): void
}>()

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const isEdit = computed(() => Boolean(props.news))

const title = ref('')
const body = ref('')
const media = ref<MediaLinks>({})
const imageFile = ref<File | File[] | null>(null)
const attachmentFile = ref<File | File[] | null>(null)
const errors = ref<Record<string, string>>({})
const busy = ref(false)

watch(
  () => [props.modelValue, props.news] as const,
  ([isOpen]) => {
    if (!isOpen) return
    const item = props.news
    title.value = item?.title ?? ''
    body.value = item?.body ?? ''
    media.value = {}
    imageFile.value = null
    attachmentFile.value = null
    errors.value = {}
  },
  { immediate: true },
)

const messageOf = (key: string): string => (key.startsWith('validation.') ? t(key) : key)

/** Autor ogłoszenia - zalogowany admin (imię albo e-mail jako fallback). */
const currentAuthorName = (): string | undefined =>
  session.user?.name?.trim() || session.user?.email?.trim() || undefined

const save = async (): Promise<void> => {
  const cleaned = {
    title: title.value.trim(),
    body: body.value.trim(),
  }
  const parsed = newsFormSchema.safeParse({
    pilgrimage: props.pilgrimageId,
    ...cleaned,
  })
  if (!parsed.success) {
    const next: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      next[String(issue.path[0] ?? 'form')] = messageOf(String(issue.message))
    }
    errors.value = next
    return
  }
  busy.value = true
  try {
    const imagePicked = firstFile(imageFile.value)
    // Zdjęcie idzie do storage jako WebP (mniejszy plik, jeden format webowy).
    const image = imagePicked ? await toWebpFile(imagePicked) : null
    const file = firstFile(attachmentFile.value)
    const invalidKey =
      (image ? attachmentError(image, 'image', 'news') : null) ??
      (file ? attachmentError(file, 'document', 'news') : null)
    if (invalidKey) {
      errors.value = { form: t(invalidKey) }
      return
    }
    const files = {
      ...(image ? { image } : {}),
      ...(file ? { file } : {}),
    }
    const hasFiles = image !== null || file !== null
    // Przy tworzeniu serwer niczego nie dopisuje (brak hooka): datę, flagę
    // i autora wysyła klient. Przy edycji te pola zostają nietknięte.
    const createPayload = {
      ...cleaned,
      pilgrimage: props.pilgrimageId,
      isPublished: true,
      publishedAt: new Date().toISOString(),
      authorName: currentAuthorName(),
    }
    const result =
      isEdit.value && props.news
        ? hasFiles
          ? await updateWithFiles(props.news.id, cleaned, files, props.news.updatedAt)
          : await adminRepos.news.update(props.news.id, cleaned, {
              expectedUpdatedAt: props.news.updatedAt,
            })
        : hasFiles
          ? await adminRepos.news.createWithFiles(createPayload, files)
          : await adminRepos.news.create(createPayload)
    if (!result.ok) {
      errors.value = { form: result.error.message || t('common.error') }
      return
    }
    Notify.create({ type: 'positive', message: t('news.saved') })
    emit('saved')
    open.value = false
  } finally {
    busy.value = false
  }
}

const updateWithFiles = (
  id: string,
  patch: { title: string; body: string },
  files: { image?: File; file?: File },
  updatedAt: string | undefined,
) =>
  adminRepos.news.updateWithFiles(id, patch, files, {
    expectedUpdatedAt: updatedAt,
  })
</script>

<template>
  <q-dialog v-model="open" persistent data-testid="admin-news-form">
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ isEdit ? t('news.edit') : t('news.create') }}</div>
      </q-card-section>

      <q-card-section class="admin-dialog-body admin-form">
        <q-banner v-if="errors.form" dense class="bg-negative text-white">{{ errors.form }}</q-banner>

        <q-input
          v-model="title"
          :label="t('news.titleField')"
          outlined
          stack-label
          :error="Boolean(errors.title)"
          :error-message="errors.title"
        />
        <q-input
          v-model="body"
          :label="t('news.body')"
          type="textarea"
          :rows="6"
          outlined
          stack-label
          :error="Boolean(errors.body)"
          :error-message="errors.body"
        />

        <MediaLinksEditor
          v-model="media"
          v-model:image-file="imageFile"
          v-model:attachment-file="attachmentFile"
          hide-urls
          :existing-image="props.news?.image"
          :existing-file="props.news?.file"
        />
      </q-card-section>

      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="open = false" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
