<script setup lang="ts">
/**
 * Dialog dokumentu pielgrzymki (ADR-0028).
 * Tworzenie dla jednej lub wielu pielgrzymek naraz, edycja tylko bieżącego rekordu.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { format, Notify } from 'quasar'
import { pilgrimageDocumentFormSchema } from '@ordynariat/shared'
import type { PilgrimageDocument } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos } from '@/stores/adminSession'
import { resolveTargets } from '@/utils/targets'
import { ATTACHMENT_ACCEPT, attachmentError, firstFile } from './MediaLinksEditor.vue'

const { t } = useI18n()
const context = useAdminContextStore()

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  document?: PilgrimageDocument | null
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'saved'): void
}>()

const open = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

const isEdit = computed(() => Boolean(props.document))

const targetOptions = computed(() => context.available.map((p) => ({ label: p.name, value: p.id })))

const targets = ref<string[]>([])
const name = ref('')
const description = ref('')
const fileUrl = ref('')
const pickedFile = ref<File | File[] | null>(null)
const fileError = ref('')
const sortOrder = ref<number | null>(null)
const isPublished = ref(false)
const errors = ref<Record<string, string>>({})
const busy = ref(false)

/** Nazwa i rozmiar wybranego pliku - czytelne dla osoby nietechnicznej. */
const pickedLabel = computed(() => {
  const single = firstFile(pickedFile.value)
  return single ? `${single.name} (${format.humanStorageSize(single.size)})` : ''
})

const onFilePicked = (value: File | File[] | null): void => {
  const single = firstFile(value)
  fileError.value = single ? (attachmentError(single, 'document', 'documents') ?? '') : ''
  if (fileError.value) pickedFile.value = null
}

watch(
  () => [props.modelValue, props.document] as const,
  ([isOpen]) => {
    if (!isOpen) return
    const doc = props.document
    name.value = doc?.name ?? ''
    description.value = doc?.description ?? ''
    fileUrl.value = doc?.fileUrl ?? ''
    pickedFile.value = null
    fileError.value = ''
    sortOrder.value = doc?.sortOrder ?? null
    isPublished.value = doc?.isPublished ?? false
    targets.value = doc ? [] : [props.pilgrimageId]
    errors.value = {}
  },
  { immediate: true },
)

const messageOf = (key: string): string => (key.startsWith('validation.') ? t(key) : key)

const save = async (): Promise<void> => {
  const base = {
    name: name.value.trim(),
    description: description.value.trim() || undefined,
    fileUrl: fileUrl.value.trim() || undefined,
    sortOrder: sortOrder.value ?? undefined,
    isPublished: isPublished.value,
  }
  const resolved = resolveTargets(targets.value, props.pilgrimageId)
  const parsed = pilgrimageDocumentFormSchema.safeParse({
    ...base,
    pilgrimage: isEdit.value
      ? (props.document?.pilgrimage ?? props.pilgrimageId)
      : (resolved[0] ?? props.pilgrimageId),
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
    const file = firstFile(pickedFile.value)
    const invalidKey = file ? attachmentError(file, 'document', 'documents') : null
    if (invalidKey) {
      errors.value = { form: t(invalidKey) }
      return
    }
    if (isEdit.value && props.document) {
      const result = file
        ? await adminRepos.documents.updateWithFile(props.document.id, parsed.data, file, {
            expectedUpdatedAt: props.document.updatedAt,
          })
        : await adminRepos.documents.update(props.document.id, parsed.data, {
            expectedUpdatedAt: props.document.updatedAt,
          })
      if (!result.ok) {
        errors.value = { form: result.error.message || t('common.error') }
        return
      }
    } else {
      let saved = 0
      let lastError = ''
      for (const target of resolved) {
        const result = file
          ? await adminRepos.documents.createWithFile({ ...parsed.data, pilgrimage: target }, file)
          : await adminRepos.documents.create({ ...parsed.data, pilgrimage: target })
        if (result.ok) saved += 1
        else lastError = result.error.message || t('common.error')
      }
      if (saved === 0) {
        errors.value = { form: lastError || t('common.error') }
        return
      }
      if (saved < resolved.length) {
        errors.value = { form: lastError || t('common.error') }
      }
    }
    Notify.create({ type: 'positive', message: t('documents.saved') })
    emit('saved')
    open.value = false
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog v-model="open" persistent data-testid="admin-document-form">
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ isEdit ? t('documents.edit') : t('documents.create') }}</div>
      </q-card-section>

      <q-card-section class="admin-dialog-body admin-form">
        <q-banner v-if="errors.form" dense class="bg-negative text-white">{{ errors.form }}</q-banner>

        <q-select
          v-if="!isEdit"
          v-model="targets"
          :options="targetOptions"
          emit-value
          map-options
          multiple
          use-chips
          :label="t('common.targets')"
          :hint="t('common.targetsHint')"
          outlined
          stack-label
          data-testid="admin-document-targets"
        />

        <q-input
          v-model="name"
          :label="t('documents.name')"
          outlined
          stack-label
          :error="Boolean(errors.name)"
          :error-message="errors.name"
        />
        <q-input
          v-model="description"
          :label="t('documents.description')"
          type="textarea"
          autogrow
          outlined
          stack-label
          :error="Boolean(errors.description)"
          :error-message="errors.description"
        />
        <q-file
          v-model="pickedFile"
          :label="t('documents.filePick')"
          outlined
          stack-label
          clearable
          :accept="ATTACHMENT_ACCEPT.document"
          :error="Boolean(fileError)"
          :error-message="fileError ? t(fileError) : ''"
          data-testid="admin-document-file"
          @update:model-value="onFilePicked"
        >
          <template #prepend>
            <q-icon name="mdi-file-upload" />
          </template>
        </q-file>
        <p v-if="pickedLabel" class="text-caption text-grey-7" data-testid="admin-document-filename">
          {{ pickedLabel }}
        </p>
        <p v-else-if="document?.file" class="text-caption text-grey-7">
          {{ t('documents.fileStored') }}: {{ document.file }}
        </p>
        <p class="text-caption text-grey-7">{{ t('documents.fileExternalHint') }}</p>
        <q-input
          v-model="fileUrl"
          :label="t('documents.fileUrl')"
          hint="/documents/... albo http(s)://..."
          outlined
          stack-label
          :error="Boolean(errors.fileUrl)"
          :error-message="errors.fileUrl"
        />
        <q-toggle v-model="isPublished" :label="t('documents.published')" />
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
      </q-card-section>

      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="open = false" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
