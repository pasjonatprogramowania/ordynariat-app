<script setup lang="ts">
/** Dialog punktu mapy (E3-10): walidacja mapPointFormSchema + coordinatesError. */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { mapPointFormSchema } from '@ordynariat/shared'
import type { MapPoint } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { coordinatesError } from '@/utils/plan'
import { resolveTargets } from '@/utils/targets'
import CoordinatePicker from './CoordinatePicker.vue'

const CATEGORIES = ['stop', 'water', 'attraction', 'other']

const { t } = useI18n()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const isEdit = computed(() => Boolean(props.point))
const targetOptions = computed(() => context.available.map((p) => ({ label: p.name, value: p.id })))
const targets = ref<string[]>([])

const props = defineProps<{ modelValue: boolean; pilgrimageId: string; point?: MapPoint | null }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

const categoryOptions = computed(() =>
  CATEGORIES.map((value) => ({ label: t(`mapPoints.categories.${value}`), value })),
)

const form = ref({
  name: '',
  description: '',
  category: 'other',
  icon: '',
  lat: 52.23 as number | null,
  lng: 21.01 as number | null,
  distanceKm: undefined as number | undefined,
  isPublished: false,
})
const errors = ref<Record<string, string>>({})
const busy = ref(false)

const resetFromPoint = (): void => {
  form.value = {
    name: props.point?.name ?? '',
    description: props.point?.description ?? '',
    category: props.point?.category ?? 'other',
    icon: props.point?.icon ?? '',
    lat: props.point?.lat ?? 52.23,
    lng: props.point?.lng ?? 21.01,
    distanceKm: props.point?.distanceKm,
    isPublished: props.point?.isPublished ?? false,
  }
  errors.value = {}
}

// Otwarcie dialogu zawsze startuje ze świeżych danych edytowanego punktu.
watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      resetFromPoint()
      targets.value = [props.pilgrimageId]
    }
  },
)

const coords = computed({
  get: () => ({ lat: form.value.lat, lng: form.value.lng }),
  set: (value: { lat: number | null; lng: number | null }) => {
    form.value.lat = value.lat
    form.value.lng = value.lng
  },
})

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  const coordKey = coordinatesError(form.value.lat, form.value.lng)
  const resolved = resolveTargets(targets.value, props.pilgrimageId)
  const parsed = mapPointFormSchema.safeParse({
    pilgrimage: resolved[0] ?? props.pilgrimageId,
    name: form.value.name.trim(),
    description: form.value.description.trim() || undefined,
    lat: form.value.lat,
    lng: form.value.lng,
    category: form.value.category || undefined,
    icon: form.value.icon.trim() || undefined,
    distanceKm: form.value.distanceKm,
    isPublished: form.value.isPublished,
  })
  const next: Record<string, string> = {}
  if (coordKey) next.lat = t(coordKey)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form')
      if (!(key in next)) {
        const raw = String(issue.message)
        next[key] = raw.startsWith('validation.') ? t(raw) : raw
      }
    }
  }
  errors.value = next
  // Blokada zapisu przy błędnych współrzędnych (E3-10 § 4).
  if (!parsed.success || coordKey) return
  busy.value = true
  try {
    if (props.point) {
      const result = await session.repos.mapPoints.update(props.point.id, parsed.data, {
        expectedUpdatedAt: props.point.updatedAt,
      })
      if (!result.ok) {
        errors.value = { form: result.error.message || t('common.error') }
        return
      }
    } else {
      let saved = 0
      let lastError = ''
      for (const target of resolved) {
        const result = await session.repos.mapPoints.create({ ...parsed.data, pilgrimage: target })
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
    Notify.create({ type: 'positive', message: t('mapPoints.saved') })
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
        <div class="text-h6">{{ props.point ? t('mapPoints.edit') : t('mapPoints.create') }}</div>
      </q-card-section>

      <q-card-section class="admin-dialog-body">
        <q-form data-testid="admin-mappoint-form" class="admin-form" @submit.prevent="save">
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
            data-testid="admin-mappoint-targets"
          />
          <q-input
            v-model="form.name"
            :label="t('mapPoints.name')"
            outlined
            stack-label
            :error="Boolean(errors.name)"
            :error-message="errors.name"
          />
          <q-input
            v-model="form.description"
            type="textarea"
            :label="t('mapPoints.description')"
            outlined
            stack-label
          />
          <q-select
            v-model="form.category"
            :options="categoryOptions"
            emit-value
            map-options
            :label="t('mapPoints.category')"
            outlined
            stack-label
          />
          <q-input
            v-model="form.icon"
            :label="t('mapPoints.icon')"
            :hint="t('mapPoints.iconHint')"
            outlined
            stack-label
          />

          <CoordinatePicker v-model="coords" />
          <div v-if="errors.lat" class="text-negative text-caption">{{ errors.lat }}</div>

          <div class="row q-col-gutter-md">
            <div class="col-12 col-sm-6">
              <q-input
                v-model.number="form.distanceKm"
                type="number"
                step="any"
                min="0"
                :label="t('mapPoints.distanceKm')"
                outlined
                stack-label
                clearable
              />
            </div>
            <div class="col-12 col-sm-6 row items-center">
              <q-toggle v-model="form.isPublished" :label="t('mapPoints.published')" />
            </div>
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
