<script setup lang="ts">
/**
 * Formularz linku do dysku (ADR-0068): opis, adres http(s), grupy, kolejność.
 * Puste grupy = link dla całej pielgrzymki. Walidacja tą samą regułą co API
 * (`driveLinkFormSchema`); błędy pól trafiają przy odpowiednim polu.
 */
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { driveLinkFormSchema, type DriveLink, type Group } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  /** `null` = nowy link. */
  target: DriveLink | null
  groups: Group[]
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  saved: []
}>()

const { t } = useI18n()
const description = ref('')
const url = ref('')
const groupIds = ref<string[]>([])
const sortOrder = ref<number | null>(null)
const busy = ref(false)
const formError = ref('')
const fieldErrors = reactive<{ description?: string; url?: string; sortOrder?: string }>({})
const isEdit = computed(() => props.target !== null)
/** Do ustawienia fokusu na pierwszym błędnym polu po walidacji. */
const descriptionRef = ref<{ focus: () => void } | null>(null)
const urlRef = ref<{ focus: () => void } | null>(null)

const reset = (): void => {
  description.value = props.target?.description ?? ''
  url.value = props.target?.url ?? ''
  groupIds.value = [...(props.target?.groups ?? [])]
  sortOrder.value = props.target?.sortOrder ?? null
  formError.value = ''
  delete fieldErrors.description
  delete fieldErrors.url
  delete fieldErrors.sortOrder
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) reset()
  },
)

const toggleGroup = (id: string, on: boolean): void => {
  groupIds.value = on ? [...new Set([...groupIds.value, id])] : groupIds.value.filter((g) => g !== id)
}

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  const parsed = driveLinkFormSchema.safeParse({
    pilgrimage: props.pilgrimageId,
    description: description.value,
    url: url.value,
    groups: groupIds.value,
    sortOrder: typeof sortOrder.value === 'number' ? sortOrder.value : undefined,
  })
  if (!parsed.success) {
    formError.value = ''
    delete fieldErrors.description
    delete fieldErrors.url
    delete fieldErrors.sortOrder
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? '')
      if (field === 'description' || field === 'url' || field === 'sortOrder') {
        fieldErrors[field] = t(issue.message)
      } else {
        formError.value = t(issue.message)
      }
    }
    // Fokus na pierwszym błędnym polu: klawiatura i czytnik nie zostają na „Zapisz”.
    await nextTick()
    window.setTimeout(() => {
      if (fieldErrors.description) descriptionRef.value?.focus()
      else if (fieldErrors.url) urlRef.value?.focus()
    }, 0)
    return
  }

  busy.value = true
  try {
    const result = props.target
      ? await adminRepos.driveLinks.update(props.target.id, parsed.data, {
          expectedUpdatedAt: props.target.updatedAt,
        })
      : await adminRepos.driveLinks.create(parsed.data)
    if (!result.ok) {
      formError.value = result.error.message || t('common.error')
      return
    }
    emit('saved')
    close()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="modelValue" @update:model-value="emit('update:modelValue', $event)">
    <q-card class="drive-form" data-testid="drive-form">
      <q-card-section>
        <div class="text-subtitle1 text-weight-bold">
          {{ isEdit ? t('driveLinks.editTitle') : t('driveLinks.createTitle') }}
        </div>
        <div class="text-caption text-grey-7 q-mt-xs">{{ t('driveLinks.requiredHint') }}</div>
      </q-card-section>

      <q-card-section class="q-gutter-md drive-form-body">
        <q-input
          ref="descriptionRef"
          v-model="description"
          outlined
          required
          aria-required="true"
          autocomplete="off"
          maxlength="300"
          counter
          :label="`${t('driveLinks.description')} *`"
          :aria-label="t('driveLinks.description')"
          :error="Boolean(fieldErrors.description)"
          :error-message="fieldErrors.description"
          input-style="font-size:max(16px, var(--fs-md));"
          data-testid="drive-form-description"
        />
        <q-input
          ref="urlRef"
          v-model="url"
          outlined
          required
          aria-required="true"
          type="url"
          inputmode="url"
          autocapitalize="off"
          autocomplete="off"
          :label="`${t('driveLinks.url')} *`"
          :aria-label="t('driveLinks.url')"
          :error="Boolean(fieldErrors.url)"
          :error-message="fieldErrors.url"
          input-style="font-size:max(16px, var(--fs-md));"
          data-testid="drive-form-url"
        />
        <div>
          <div class="text-body2 q-mb-xs">{{ t('driveLinks.groups') }}</div>
          <p v-if="!groups.length" class="text-caption text-grey-7">{{ t('driveLinks.noGroups') }}</p>
          <q-checkbox
            v-for="group in groups"
            :key="group.id"
            :model-value="groupIds.includes(group.id)"
            :label="group.name"
            class="drive-form-group"
            :data-testid="`drive-form-group-${group.id}`"
            @update:model-value="(on) => toggleGroup(group.id, Boolean(on))"
          />
        </div>
        <q-input
          v-model.number="sortOrder"
          outlined
          type="number"
          inputmode="numeric"
          :label="t('driveLinks.sortOrder')"
          :error="Boolean(fieldErrors.sortOrder)"
          :error-message="fieldErrors.sortOrder"
          input-style="font-size:max(16px, var(--fs-md));"
          data-testid="drive-form-order"
        />
        <p v-if="formError" class="text-negative" role="alert">{{ formError }}</p>
      </q-card-section>

      <q-card-actions align="right" class="q-pa-md">
        <q-btn flat no-caps :label="t('common.cancel')" class="drive-form-action" @click="close" />
        <q-btn
          color="primary"
          unelevated
          no-caps
          :label="t('common.save')"
          :loading="busy"
          class="drive-form-action"
          data-testid="drive-form-save"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<style scoped>
/* Karta mieści się w wysokości ekranu; przewija się tylko pole formularza, a przyciski zostają na dole. */
.drive-form {
  display: flex;
  flex-direction: column;
  width: min(94vw, 480px);
  max-height: 90vh;
  border-radius: 16px;
}
.drive-form-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
}
.drive-form-action,
.drive-form-group {
  min-height: 44px;
}
</style>
