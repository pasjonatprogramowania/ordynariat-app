<script setup lang="ts">
/**
 * Dialog trasy mapy: punkt początkowy i końcowy spośród istniejących
 * punktów pielgrzymki, nazwa/opis, toggle publikacji.
 *
 * Kontrakt backendu (kolekcja `map_routes`, ADR-0037): typy i schemat
 * z @ordynariat/shared. Repo `mapRoutes` w @ordynariat/api-client jeszcze
 * nie istnieje - dostęp przez rzutowanie z łagodnym brakiem (banner).
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { mapRouteFormSchema } from '@ordynariat/shared'
import type { MapRoute, MapRouteFormInput, Result } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'

/** Minimalny kształt punktu do wyboru końcówek trasy. */
export interface MapRoutePointOption {
  id: string
  name: string
}

interface MapRoutesRepo {
  create: (input: MapRouteFormInput) => Promise<Result<MapRoute>>
  update: (
    id: string,
    patch: Partial<MapRouteFormInput>,
    options?: { expectedUpdatedAt?: string },
  ) => Promise<Result<MapRoute>>
}

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  points: MapRoutePointOption[]
  route?: MapRoute | null
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

const { t } = useI18n()

const form = ref({
  name: '',
  description: '',
  from: '',
  to: '',
  sortOrder: null as number | null,
  isPublished: false,
})
const errors = ref<Record<string, string>>({})
const busy = ref(false)
const repoMissing = ref(false)

const pointOptions = computed(() =>
  [...props.points]
    .sort((a, b) => a.name.localeCompare(b.name, 'pl'))
    .map((point) => ({ label: point.name, value: point.id })),
)

const resetFromRoute = (): void => {
  form.value = {
    name: props.route?.name ?? '',
    description: props.route?.description ?? '',
    from: props.route?.from ?? '',
    to: props.route?.to ?? '',
    sortOrder: props.route?.sortOrder ?? null,
    isPublished: props.route?.isPublished ?? false,
  }
  errors.value = {}
  repoMissing.value = false
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) resetFromRoute()
  },
)

/** Repo tras - do czasu dowiezienia B1 może go nie być (packages/api-client). */
const routesRepo = (): MapRoutesRepo | null =>
  (adminRepos as unknown as { mapRoutes?: MapRoutesRepo }).mapRoutes ?? null

const close = (): void => emit('update:modelValue', false)

const save = async (): Promise<void> => {
  const parsed = mapRouteFormSchema.safeParse({
    pilgrimage: props.pilgrimageId,
    name: form.value.name.trim(),
    description: form.value.description.trim() || undefined,
    from: form.value.from,
    to: form.value.to,
    sortOrder: form.value.sortOrder ?? undefined,
    isPublished: form.value.isPublished,
  })
  const next: Record<string, string> = {}
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form')
      if (!(key in next)) {
        const raw = String(issue.message)
        // `validation.route` (from != to) nie ma klucza w locale - mapujemy lokalnie.
        next[key] =
          raw === 'validation.route'
            ? t('mapRoutes.samePoints')
            : raw.startsWith('validation.')
              ? t(raw)
              : raw
      }
    }
  }
  errors.value = next
  if (!parsed.success) return

  const repo = routesRepo()
  if (!repo) {
    repoMissing.value = true
    return
  }
  busy.value = true
  try {
    const result = props.route
      ? await repo.update(props.route.id, parsed.data, { expectedUpdatedAt: props.route.updatedAt })
      : await repo.create(parsed.data)
    if (!result.ok) {
      errors.value = { form: result.error.message || t('common.error') }
      return
    }
    Notify.create({ type: 'positive', message: t('mapRoutes.saved') })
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
        <div class="text-h6">{{ props.route ? t('mapRoutes.edit') : t('mapRoutes.create') }}</div>
      </q-card-section>

      <q-card-section class="admin-dialog-body">
        <q-form data-testid="admin-maproute-form" class="admin-form" @submit.prevent="save">
          <q-banner v-if="errors.form" dense class="bg-negative text-white">{{ errors.form }}</q-banner>
          <q-banner v-if="repoMissing" dense class="bg-warning text-black">
            {{ t('mapRoutes.repoMissing') }}
          </q-banner>

          <q-input
            v-model="form.name"
            :label="t('mapRoutes.name')"
            outlined
            stack-label
            :error="Boolean(errors.name)"
            :error-message="errors.name"
          />
          <q-input
            v-model="form.description"
            type="textarea"
            :label="t('mapRoutes.description')"
            outlined
            stack-label
          />
          <q-select
            v-model="form.from"
            :options="pointOptions"
            emit-value
            map-options
            :label="t('mapRoutes.from')"
            outlined
            stack-label
            :error="Boolean(errors.from)"
            :error-message="errors.from"
            data-testid="admin-maproute-from"
          />
          <q-select
            v-model="form.to"
            :options="pointOptions"
            emit-value
            map-options
            :label="t('mapRoutes.to')"
            outlined
            stack-label
            :error="Boolean(errors.to)"
            :error-message="errors.to"
            data-testid="admin-maproute-to"
          />
          <q-toggle v-model="form.isPublished" :label="t('mapRoutes.published')" />
          <q-input
            v-model.number="form.sortOrder"
            type="number"
            :label="t('common.sortOrder')"
            outlined
            stack-label
            clearable
            :error="Boolean(errors.sortOrder)"
            :error-message="errors.sortOrder"
          />
        </q-form>
      </q-card-section>

      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
