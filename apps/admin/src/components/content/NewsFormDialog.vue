<script setup lang="ts">
/**
 * Dialog ogłoszenia (aktualności) - tworzenie i edycja.
 *
 * Treść jest czystym tekstem (bez HTML). Adresy zdjęcia, pliku i linku
 * przechodzą walidację `newsFormSchema`. Osobę odpowiedzialną można wybrać
 * z książki kontaktów albo wpisać ręcznie.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { newsFormSchema } from '@ordynariat/shared'
import type { NewsItem, Person } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import MediaLinksEditor, { type MediaLinks, attachmentError, firstFile } from './MediaLinksEditor.vue'
import PersonSelect from './PersonSelect.vue'

const { t } = useI18n()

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
const excerpt = ref('')
const body = ref('')
const media = ref<MediaLinks>({})
const imageFile = ref<File | File[] | null>(null)
const attachmentFile = ref<File | File[] | null>(null)
const sortOrder = ref<number | null>(null)
const isPublished = ref(false)
const publishedAt = ref('')
const authorId = ref<string | null>(null)
const authorName = ref('')
const authorRole = ref('')
const authorPhone = ref('')
const errors = ref<Record<string, string>>({})
const busy = ref(false)

watch(
  () => [props.modelValue, props.news] as const,
  ([isOpen]) => {
    if (!isOpen) return
    const item = props.news
    title.value = item?.title ?? ''
    excerpt.value = item?.excerpt ?? ''
    body.value = item?.body ?? ''
    media.value = {
      imageUrl: item?.imageUrl,
      fileUrl: item?.fileUrl,
      linkUrl: item?.linkUrl,
      linkTitle: item?.linkTitle,
    }
    imageFile.value = null
    attachmentFile.value = null
    sortOrder.value = item?.sortOrder ?? null
    isPublished.value = item?.isPublished ?? false
    publishedAt.value = item?.publishedAt?.slice(0, 10) ?? ''
    authorId.value = null
    authorName.value = item?.authorName ?? ''
    authorRole.value = item?.authorRole ?? ''
    authorPhone.value = item?.authorPhone ?? ''
    errors.value = {}
  },
  { immediate: true },
)

/** Wybór z książki kontaktów wypełnia trzy pola autora; można je potem zmienić. */
const onPersonPicked = (person: Person | null): void => {
  authorName.value = person?.name ?? ''
  authorRole.value = person?.role ?? ''
  authorPhone.value = person?.phone ?? ''
}

const messageOf = (key: string): string => (key.startsWith('validation.') ? t(key) : key)

/** Ten sam format co `isoDate` w `@ordynariat/shared` (RRRR-MM-DD). */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const save = async (): Promise<void> => {
  const publishedAtValue = (publishedAt.value ?? '').trim()
  if (publishedAtValue && !ISO_DATE.test(publishedAtValue)) {
    errors.value = { publishedAt: t('validation.date') }
    return
  }
  const cleaned = {
    title: title.value.trim(),
    body: body.value.trim(),
    excerpt: excerpt.value.trim() || undefined,
    imageUrl: media.value.imageUrl?.trim() || undefined,
    fileUrl: media.value.fileUrl?.trim() || undefined,
    linkUrl: media.value.linkUrl?.trim() || undefined,
    linkTitle: media.value.linkTitle?.trim() || undefined,
    isPublished: isPublished.value,
    publishedAt: publishedAtValue || undefined,
    authorName: authorName.value.trim() || undefined,
    authorRole: authorRole.value.trim() || undefined,
    authorPhone: authorPhone.value.trim() || undefined,
  }
  const parsed = newsFormSchema.safeParse({
    pilgrimage: props.pilgrimageId,
    ...cleaned,
    sortOrder: sortOrder.value ?? undefined,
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
    const image = firstFile(imageFile.value)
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
    const result =
      isEdit.value && props.news
        ? hasFiles
          ? await adminRepos.news.updateWithFiles(props.news.id, parsed.data, files, {
              expectedUpdatedAt: props.news.updatedAt,
            })
          : await adminRepos.news.update(props.news.id, parsed.data, {
              expectedUpdatedAt: props.news.updatedAt,
            })
        : hasFiles
          ? await adminRepos.news.createWithFiles(parsed.data, files)
          : await adminRepos.news.create(parsed.data)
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
          v-model="excerpt"
          :label="t('news.excerpt')"
          type="textarea"
          :rows="2"
          outlined
          stack-label
          :error="Boolean(errors.excerpt)"
          :error-message="errors.excerpt"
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
          :existing-image="props.news?.image"
          :existing-file="props.news?.file"
        />

        <div class="row q-col-gutter-sm items-center">
          <div class="col-12 col-sm-6">
            <q-input
              v-model="publishedAt"
              type="date"
              :label="t('news.publishedAt')"
              outlined
              stack-label
              clearable
              :error="Boolean(errors.publishedAt)"
              :error-message="errors.publishedAt"
            />
          </div>
          <div class="col-12 col-sm-6">
            <q-toggle v-model="isPublished" :label="t('news.published')" />
          </div>
        </div>

        <q-input
          v-model.number="sortOrder"
          type="number"
          :label="t('common.sortOrder')"
          outlined
          stack-label
          clearable
          :error="Boolean(errors.sortOrder)"
          :error-message="errors.sortOrder"
        />

        <div class="text-subtitle2">{{ t('news.author') }}</div>
        <PersonSelect
          v-model="authorId"
          :pilgrimage-id="pilgrimageId"
          :label="t('news.author')"
          @picked="onPersonPicked"
        />
        <q-input
          v-model="authorName"
          :label="t('news.authorName')"
          outlined
          stack-label
          :error="Boolean(errors.authorName)"
          :error-message="errors.authorName"
        />
        <div class="row q-col-gutter-sm">
          <div class="col-12 col-sm-6">
            <q-input
              v-model="authorRole"
              :label="t('news.authorRole')"
              outlined
              stack-label
              :error="Boolean(errors.authorRole)"
              :error-message="errors.authorRole"
            />
          </div>
          <div class="col-12 col-sm-6">
            <q-input
              v-model="authorPhone"
              type="tel"
              inputmode="tel"
              autocomplete="tel"
              :label="t('news.authorPhone')"
              outlined
              stack-label
              :error="Boolean(errors.authorPhone)"
              :error-message="errors.authorPhone"
            />
          </div>
        </div>
      </q-card-section>

      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="open = false" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
