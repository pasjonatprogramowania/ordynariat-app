<script setup lang="ts">
/** Dialog dnia planu (E3-09): tworzenie i edycja, walidacja planDayFormSchema. */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { planDayFormSchema } from '@ordynariat/shared'
import type { Group, PlanDay } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'

const { t } = useI18n()

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  day?: PlanDay | null
  /** Grupy nowego dnia, gdy panel jest filtrowany po grupie (ADR-0102). */
  defaultGroups?: string[]
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

const form = ref({
  date: '',
  dayNumber: 1,
  title: '',
  route: '',
  isPublished: false,
  groups: [] as string[],
})
const errors = ref<Record<string, string>>({})
const busy = ref(false)
/** Grupy pielgrzymki do wyboru odbiorców dnia (ADR-0102). */
const groups = ref<Group[]>([])
const groupOptions = computed(() => groups.value.map((group) => ({ label: group.name, value: group.id })))

const loadGroups = async (): Promise<void> => {
  groups.value = []
  if (!props.pilgrimageId) return
  const result = await adminRepos.groups.list(props.pilgrimageId)
  if (result.ok) groups.value = result.data
}

const resetFromDay = (): void => {
  form.value = {
    date: props.day?.date.slice(0, 10) ?? '',
    dayNumber: props.day?.dayNumber ?? 1,
    title: props.day?.title ?? '',
    route: props.day?.route ?? '',
    isPublished: props.day?.isPublished ?? false,
    groups: [...(props.day?.groups ?? props.defaultGroups ?? [])],
  }
  errors.value = {}
}

// Otwarcie dialogu zawsze startuje ze świeżych danych edytowanego dnia.
watch(
  () => props.modelValue,
  (open) => {
    if (!open) return
    resetFromDay()
    void loadGroups()
  },
)

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  const parsed = planDayFormSchema.safeParse({
    pilgrimage: props.pilgrimageId,
    date: form.value.date,
    dayNumber: form.value.dayNumber,
    title: form.value.title.trim() || undefined,
    route: form.value.route.trim() || undefined,
    isPublished: form.value.isPublished,
    groups: form.value.groups,
  })
  const next: Record<string, string> = {}
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const raw = String(issue.message)
      next[String(issue.path[0] ?? 'form')] = raw.startsWith('validation.') ? t(raw) : raw
    }
  }
  errors.value = next
  if (!parsed.success) return
  busy.value = true
  try {
    const result = props.day
      ? await adminRepos.planDays.update(props.day.id, parsed.data, {
          expectedUpdatedAt: props.day.updatedAt,
        })
      : await adminRepos.planDays.create(parsed.data)
    if (!result.ok) {
      errors.value = { form: result.error.message || t('common.error') }
      return
    }
    Notify.create({ type: 'positive', message: t('common.saved') })
    emit('saved')
    close()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="props.modelValue" persistent @update:model-value="close">
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ props.day ? t('plan.editDay') : t('plan.addDay') }}</div>
      </q-card-section>
      <q-card-section class="admin-dialog-body admin-form">
        <q-banner v-if="errors.form" dense class="bg-negative text-white">{{ errors.form }}</q-banner>
        <q-input
          v-model="form.date"
          type="date"
          :label="t('plan.date')"
          outlined
          dense
          :error="Boolean(errors.date)"
          :error-message="errors.date"
        />
        <q-input
          v-model.number="form.dayNumber"
          type="number"
          min="1"
          :label="t('plan.dayNumber')"
          outlined
          dense
          :error="Boolean(errors.dayNumber)"
          :error-message="errors.dayNumber"
        />
        <q-input
          v-model="form.title"
          :label="t('plan.dayTitle')"
          outlined
          dense
          :error="Boolean(errors.title)"
          :error-message="errors.title"
        />
        <q-input
          v-model="form.route"
          :label="t('plan.route')"
          outlined
          dense
          :error="Boolean(errors.route)"
          :error-message="errors.route"
        />
        <q-select
          v-model="form.groups"
          :options="groupOptions"
          multiple
          emit-value
          map-options
          :label="t('plan.groups')"
          :hint="t('plan.groupsHint')"
          outlined
          dense
          data-testid="day-form-groups"
        />
        <q-toggle v-model="form.isPublished" :label="t('plan.published')" />
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
