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
import type { Group, NewsItem } from '@ordynariat/shared'
import { toWebpFile } from '@ordynariat/ui/utils/image'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import MediaLinksEditor, { type MediaLinks, attachmentError, firstFile } from './MediaLinksEditor.vue'

const { t } = useI18n()
const session = useAdminSessionStore()

const props = defineProps<{
  pilgrimageId: string
  news?: NewsItem | null
}>()

const open = defineModel<boolean>({ required: true })

const emit = defineEmits<{
  (e: 'saved'): void
}>()

const isEdit = computed(() => Boolean(props.news))

const title = ref('')
const body = ref('')
const media = ref<MediaLinks>({})
const imageFile = ref<File | File[] | null>(null)
const attachmentFile = ref<File | File[] | null>(null)
const errors = ref<Record<string, string>>({})
const busy = ref(false)
/** Odbiorcy: cała pielgrzymka (puste `groups`) albo wybrane grupy (ADR-0102). */
const audienceAll = ref(true)
const selectedGroups = ref<string[]>([])
const groups = ref<Group[]>([])
const groupOptions = computed(() => groups.value.map((group) => ({ label: group.name, value: group.id })))

const loadGroups = async (): Promise<void> => {
  const result = await adminRepos.groups.list(props.pilgrimageId)
  groups.value = result.ok ? result.data : []
}

watch(
  () => [open.value, props.news] as const,
  ([isOpen]) => {
    if (!isOpen) return
    const item = props.news
    title.value = item?.title ?? ''
    body.value = item?.body ?? ''
    media.value = {}
    imageFile.value = null
    attachmentFile.value = null
    errors.value = {}
    audienceAll.value = (item?.groups?.length ?? 0) === 0
    selectedGroups.value = item?.groups ?? []
    void loadGroups()
  },
  { immediate: true },
)

const messageOf = (key: string): string => (key.startsWith('validation.') ? t(key) : key)

/** Autor ogłoszenia - nazwa wyświetlana (bez ujawniania surowego e-maila). */
const currentAuthorName = (): string => session.user?.name?.trim() || 'Organizator'

const save = async (): Promise<void> => {
  const cleaned = {
    title: title.value.trim(),
    body: body.value.trim(),
    groups: audienceAll.value ? [] : [...selectedGroups.value],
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
    if (!audienceAll.value && selectedGroups.value.length === 0) {
      errors.value = { groups: t('news.groupsRequired') }
      return
    }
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
  patch: { title: string; body: string; groups: string[] },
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

        <div>
          <div class="text-caption q-mb-xs">{{ t('news.audience') }}</div>
          <q-option-group
            v-model="audienceAll"
            :options="[
              { label: t('news.audienceAll'), value: true },
              { label: t('news.audienceGroups'), value: false },
            ]"
            color="primary"
            data-testid="admin-news-audience"
          />
          <q-select
            v-if="!audienceAll"
            v-model="selectedGroups"
            :options="groupOptions"
            multiple
            emit-value
            map-options
            :label="t('news.groups')"
            outlined
            stack-label
            data-testid="admin-news-groups"
            :error="Boolean(errors.groups)"
            :error-message="errors.groups"
          />
        </div>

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
