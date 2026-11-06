<script setup lang="ts">
/**
 * Dialog formularza modlitwy (E3-08) - treść jako czysty tekst.
 * Przy zapisie `stripHtml(body)`; HTML od użytkownika jest zakazany.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { canPublishContent, prayerFormSchema, slugify } from '@ordynariat/shared'
import type { Prayer } from '@ordynariat/shared'
import { useAdminSessionStore } from '@/stores/adminSession'
import { stripHtml } from '@/utils/gdpr'

const { t } = useI18n()
const session = useAdminSessionStore()

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  prayer?: Prayer | null
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'saved'): void
}>()

const open = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
})

const isEdit = computed(() => Boolean(props.prayer))
/** Bramka publikacji (ADR-0018) - formularz nie edytuje pól proweniencji. */
const provenanceReady = computed(() => canPublishContent(props.prayer?.provenance))

const title = ref('')
const slug = ref('')
const slugTouched = ref(false)
const category = ref('')
const subtitle = ref('')
const body = ref('')
const isPublished = ref(false)
const errors = ref<Record<string, string>>({})
const busy = ref(false)

/** Przepisanie danych modlitwy do formularza przy otwarciu. */
watch(
  () => [props.modelValue, props.prayer] as const,
  ([isOpen]) => {
    if (!isOpen) return
    const prayer = props.prayer
    title.value = prayer?.title ?? ''
    slug.value = prayer?.slug ?? ''
    slugTouched.value = Boolean(prayer)
    category.value = prayer?.category ?? ''
    subtitle.value = prayer?.subtitle ?? ''
    body.value = prayer?.body ?? ''
    isPublished.value = canPublishContent(prayer?.provenance) ? (prayer?.isPublished ?? false) : false
    errors.value = {}
  },
  { immediate: true },
)

/** Slug generuje się z tytułu tylko przy tworzeniu i przed ręczną edycją. */
watch(title, (v) => {
  if (!isEdit.value && !slugTouched.value) slug.value = slugify(v)
})

/** Zapis - HTML usuwany przed walidacją; zmiana treści = powiadomienie. */
const save = async (): Promise<void> => {
  errors.value = {}
  const cleaned = stripHtml(body.value)
  if (cleaned !== body.value.trim()) {
    body.value = cleaned
    Notify.create({ type: 'warning', message: t('prayers.htmlStripped') })
  }
  const payload = {
    pilgrimage: props.pilgrimageId,
    slug: slug.value.trim(),
    title: title.value.trim(),
    category: category.value.trim() || undefined,
    subtitle: subtitle.value.trim() || undefined,
    body: cleaned,
    isPublished: isPublished.value,
    provenance: props.prayer?.provenance,
  }
  const parsed = prayerFormSchema.safeParse(payload)
  if (!parsed.success) {
    const next: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      next[String(issue.path[0] ?? 'form')] = t(String(issue.message))
    }
    errors.value = next
    return
  }
  busy.value = true
  try {
    const result =
      isEdit.value && props.prayer
        ? await session.repos.prayers.update(props.prayer.id, parsed.data, {
            expectedUpdatedAt: props.prayer.updatedAt,
          })
        : await session.repos.prayers.create(parsed.data)
    if (!result.ok) {
      errors.value = { form: result.error.message || t('common.error') }
      return
    }
    Notify.create({ type: 'positive', message: t('prayers.saved') })
    emit('saved')
    open.value = false
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog v-model="open" persistent data-testid="admin-prayer-form">
    <q-card style="min-width: 360px; max-width: 600px">
      <q-card-section>
        <div class="text-h6">{{ isEdit ? t('prayers.edit') : t('prayers.create') }}</div>
      </q-card-section>
      <q-card-section class="q-gutter-sm">
        <q-banner v-if="errors.form" dense class="bg-negative text-white">{{ errors.form }}</q-banner>
        <q-input
          v-model="title"
          :label="t('prayers.prayerTitle')"
          outlined
          dense
          :error="Boolean(errors.title)"
          :error-message="errors.title"
        />
        <q-input
          v-model="slug"
          :label="t('prayers.slug')"
          outlined
          dense
          :error="Boolean(errors.slug)"
          :error-message="errors.slug"
          @update:model-value="slugTouched = true"
        />
        <q-input
          v-model="category"
          :label="t('prayers.category')"
          outlined
          dense
          :error="Boolean(errors.category)"
          :error-message="errors.category"
        />
        <q-input
          v-model="subtitle"
          :label="t('prayers.subtitle')"
          outlined
          dense
          :error="Boolean(errors.subtitle)"
          :error-message="errors.subtitle"
        />
        <q-input
          v-model="body"
          :label="t('prayers.body')"
          type="textarea"
          outlined
          :error="Boolean(errors.body)"
          :error-message="errors.body"
        />
        <q-toggle v-model="isPublished" :label="t('prayers.status')" :disable="!provenanceReady" />
        <div v-if="!provenanceReady" class="text-caption text-grey-7">
          {{ t('prayers.provenanceLocked') }}
        </div>
      </q-card-section>
      <q-card-actions align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="open = false" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
