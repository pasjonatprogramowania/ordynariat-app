<script setup lang="ts">
/** Dialog formularza pielgrzymki (E3-06): tworzenie i edycja, walidacja zod. */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { pilgrimageFormSchema } from '@ordynariat/shared'
import type { Pilgrimage } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import { dateRangeError, uniqueSlug } from '@/utils/pilgrimages'

const props = defineProps<{
  pilgrimage?: Pilgrimage | null
  takenSlugs?: string[]
}>()

const model = defineModel<boolean>({ required: true })

const emit = defineEmits<{
  (e: 'saved'): void
}>()

const { t } = useI18n()

const isEdit = computed(() => Boolean(props.pilgrimage))

/** Lokalny stan formularza - wartości tekstowe, liczby przez v-model.number. */
const form = ref({
  name: '',
  slug: '',
  edition: 1,
  startDate: '',
  endDate: '',
  description: '',
  status: 'draft' as Pilgrimage['status'],
  enrollmentOpen: false,
  enrollmentOpensAt: '',
  enrollmentClosesAt: '',
  capacity: undefined as number | undefined,
  contactName: '',
  contactPhone: '',
  /** Pozytywny stan UI: przełącznik „Czat pielgrzymki”; payload to chatDisabled = !chatEnabled. */
  chatEnabled: true,
})
const errors = ref<Record<string, string>>({})
const busy = ref(false)

const statusOptions = computed(() => [
  { label: t('pilgrimages.statusLabel.draft'), value: 'draft' },
  { label: t('pilgrimages.statusLabel.published'), value: 'published' },
  { label: t('pilgrimages.statusLabel.archived'), value: 'archived' },
])

/** Otwarcie dialogu przepisuje formularz z rekordu albo czyści pod tworzenie. */
watch(
  () => model.value,
  (open) => {
    if (!open) return
    errors.value = {}
    const p = props.pilgrimage
    if (p) {
      form.value = {
        name: p.name,
        slug: p.slug,
        edition: p.edition,
        startDate: p.startDate,
        endDate: p.endDate,
        description: p.description ?? '',
        status: p.status,
        enrollmentOpen: p.enrollmentOpen,
        enrollmentOpensAt: p.enrollmentOpensAt ?? '',
        enrollmentClosesAt: p.enrollmentClosesAt ?? '',
        capacity: p.capacity,
        contactName: p.contactName ?? '',
        contactPhone: p.contactPhone ?? '',
        chatEnabled: !p.chatDisabled,
      }
    } else {
      form.value = {
        name: '',
        slug: '',
        edition: 1,
        startDate: '',
        endDate: '',
        description: '',
        status: 'draft',
        enrollmentOpen: false,
        enrollmentOpensAt: '',
        enrollmentClosesAt: '',
        capacity: undefined,
        contactName: '',
        contactPhone: '',
        chatEnabled: true,
      }
    }
  },
)

const close = (): void => {
  model.value = false
}

/** Slug tylko przy tworzeniu; przy edycji zostaje oryginalny. */
const onNameBlur = (): void => {
  if (isEdit.value || form.value.slug) return
  form.value.slug = uniqueSlug(form.value.name, props.takenSlugs ?? [])
}

const save = async (): Promise<void> => {
  const rangeKey = dateRangeError(form.value.startDate, form.value.endDate)
  const parsed = pilgrimageFormSchema.safeParse({
    ...form.value,
    chatDisabled: !form.value.chatEnabled,
    description: form.value.description || undefined,
    enrollmentOpensAt: form.value.enrollmentOpensAt || undefined,
    enrollmentClosesAt: form.value.enrollmentClosesAt || undefined,
    capacity: form.value.capacity ?? undefined,
    contactName: form.value.contactName || undefined,
    contactPhone: form.value.contactPhone || undefined,
  })
  const fieldErrors: Record<string, string> = {}
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form')
      // Komunikaty zod to klucze i18n (validation.*); brak klucza = surowy tekst.
      const raw = String(issue.message)
      fieldErrors[key] = raw.startsWith('validation.') ? t(raw) : raw
    }
  }
  if (rangeKey) fieldErrors.endDate = t(rangeKey)
  errors.value = fieldErrors
  if (!parsed.success || rangeKey) return

  busy.value = true
  try {
    // Tworzenie: defaulty collectPesel/retentionMonths ze schematu zod (false/0).
    // Edycja: zachowaj wartości historyczne rekordu - formularz ich nie pokazuje
    // (semantyka update bez zmian: nadal pełny obiekt, bez resetu do defaultów).
    const payload = { ...parsed.data }
    if (isEdit.value && props.pilgrimage) {
      payload.collectPesel = props.pilgrimage.collectPesel
      payload.retentionMonths = props.pilgrimage.retentionMonths
    }
    const result =
      isEdit.value && props.pilgrimage
        ? await adminRepos.pilgrimages.update(props.pilgrimage.id, payload, {
            expectedUpdatedAt: props.pilgrimage.updatedAt,
          })
        : await adminRepos.pilgrimages.create(payload)
    if (!result.ok) {
      // Błędy polowe z API (details[].path) lądują przy polach, reszta w bannerze.
      if (result.error.details) {
        for (const detail of result.error.details) {
          // Brakujacy klucz i18n zwraca sam klucz - to akceptowalny komunikat.
          fieldErrors[detail.path] = t(detail.messageKey)
        }
      }
      fieldErrors.form = result.error.message || t('common.error')
      errors.value = { ...fieldErrors }
      return
    }
    Notify.create({
      type: 'positive',
      message: isEdit.value ? t('pilgrimages.updated') : t('pilgrimages.created'),
    })
    close()
    emit('saved')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog v-model="model" persistent>
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">
          {{ isEdit ? t('pilgrimages.edit') : t('pilgrimages.create') }}
        </div>
      </q-card-section>

      <q-card-section class="admin-dialog-body admin-form">
        <q-form data-testid="admin-pilgrimage-form" class="admin-form" @submit.prevent="save">
          <q-banner v-if="errors.form" dense class="bg-negative text-white">
            {{ errors.form }}
          </q-banner>

          <q-input
            v-model="form.name"
            :label="t('pilgrimages.name')"
            outlined
            dense
            :error="Boolean(errors.name)"
            :error-message="errors.name"
            @blur="onNameBlur"
          />
          <q-input
            v-model="form.slug"
            :label="t('pilgrimages.slug')"
            outlined
            dense
            :disable="isEdit"
            :error="Boolean(errors.slug)"
            :error-message="errors.slug"
          />
          <div class="row q-col-gutter-sm">
            <div class="col-6">
              <q-input
                v-model.number="form.edition"
                type="number"
                :label="t('pilgrimages.edition')"
                outlined
                dense
                :error="Boolean(errors.edition)"
                :error-message="errors.edition"
              />
            </div>
            <div class="col-6">
              <q-select
                v-model="form.status"
                :options="statusOptions"
                emit-value
                map-options
                :label="t('pilgrimages.status')"
                outlined
                dense
                :error="Boolean(errors.status)"
                :error-message="errors.status"
              />
            </div>
          </div>
          <div class="row q-col-gutter-sm">
            <div class="col-6">
              <q-input
                v-model="form.startDate"
                type="date"
                :label="t('pilgrimages.startDate')"
                outlined
                dense
                :error="Boolean(errors.startDate)"
                :error-message="errors.startDate"
              />
            </div>
            <div class="col-6">
              <q-input
                v-model="form.endDate"
                type="date"
                :label="t('pilgrimages.endDate')"
                outlined
                dense
                :error="Boolean(errors.endDate)"
                :error-message="errors.endDate"
              />
            </div>
          </div>
          <q-input
            v-model="form.description"
            type="textarea"
            :label="t('pilgrimages.description')"
            outlined
            dense
            :error="Boolean(errors.description)"
            :error-message="errors.description"
          />
          <div class="row q-col-gutter-sm">
            <div class="col-6">
              <q-input
                v-model.number="form.capacity"
                type="number"
                :label="t('pilgrimages.capacity')"
                outlined
                dense
                clearable
                :error="Boolean(errors.capacity)"
                :error-message="errors.capacity"
              />
            </div>
            <div class="col-6 row items-center">
              <q-toggle v-model="form.enrollmentOpen" :label="t('pilgrimages.enrollmentOpen')" />
            </div>
          </div>
          <div class="row q-col-gutter-sm">
            <div class="col-6">
              <q-input
                v-model="form.enrollmentOpensAt"
                type="date"
                :label="t('pilgrimages.enrollmentOpensAt')"
                outlined
                dense
                clearable
                :error="Boolean(errors.enrollmentOpensAt)"
                :error-message="errors.enrollmentOpensAt"
              />
            </div>
            <div class="col-6">
              <q-input
                v-model="form.enrollmentClosesAt"
                type="date"
                :label="t('pilgrimages.enrollmentClosesAt')"
                outlined
                dense
                clearable
                :error="Boolean(errors.enrollmentClosesAt)"
                :error-message="errors.enrollmentClosesAt"
              />
            </div>
          </div>
          <q-input
            v-model="form.contactName"
            :label="t('pilgrimages.contactName')"
            outlined
            dense
            :error="Boolean(errors.contactName)"
            :error-message="errors.contactName"
          />
          <q-input
            v-model="form.contactPhone"
            :label="t('pilgrimages.contactPhone')"
            outlined
            dense
            :error="Boolean(errors.contactPhone)"
            :error-message="errors.contactPhone"
          />
          <div>
            <q-toggle
              v-model="form.chatEnabled"
              :label="t('pilgrimages.chatEnabled')"
              data-testid="pilgrimage-chat-toggle"
              style="min-height: 44px"
            />
            <div class="text-caption text-grey-7">{{ t('pilgrimages.chatHint') }}</div>
          </div>
        </q-form>
      </q-card-section>

      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
