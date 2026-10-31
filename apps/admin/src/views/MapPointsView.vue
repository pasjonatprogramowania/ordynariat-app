<script setup lang="ts">
/**
 * Punkty mapy - tabela z filtrem kategorii i wyszukiwaniem (Z-12).
 * Dodawanie/edycja/usuwanie w dialogu.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify, morph } from 'quasar'
import type { MapPoint } from '@ordynariat/shared'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import {
  MAP_POINT_CATEGORIES,
  filterMapPoints,
  mapPointCategoryKey,
  mapPointFormDefaults,
  mapPointToForm,
  parseGoogleCoordinates,
  toMapPointPayload,
  validateMapPointForm,
} from '@/utils/mapPoints'
import type { MapPointFormData } from '@/utils/mapPoints'

const { t } = useI18n()
const route = useRoute()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const items = ref<MapPoint[]>([])
const loading = ref(false)
const error = ref('')
const categoryFilter = ref<string | null>(null)
const search = ref('')

const filtered = computed(() =>
  filterMapPoints(items.value, { category: categoryFilter.value, search: search.value }),
)

const clearFilters = (): void => {
  categoryFilter.value = null
  search.value = ''
}

const fetchAll = async (): Promise<void> => {
  if (!pilgrimageId.value) return
  loading.value = true
  error.value = ''
  try {
    const result = await session.repos.mapPoints.list(pilgrimageId.value, {
      sort: 'name',
      perPage: 200,
    })
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    items.value = result.data
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  await fetchAll()
})

/* ------------------------- dialog ------------------------- */

const dialogOpen = ref(false)
const editing = ref<MapPoint | null>(null)
const form = ref<MapPointFormData>(mapPointFormDefaults())
const formErrors = ref<Record<string, string>>({})

/** Jedno pole na format z Google Maps: `43.298591, -0.384441`. */
const coordinates = computed({
  get: () => (form.value.lat && form.value.lng ? `${form.value.lat}, ${form.value.lng}` : ''),
  set: (value: string) => {
    const parsed = parseGoogleCoordinates(value)
    if (parsed) {
      form.value.lat = String(parsed.lat)
      form.value.lng = String(parsed.lng)
    }
  },
})
const busy = ref(false)

const openNew = (event?: Event): void => {
  editing.value = null
  form.value = mapPointFormDefaults()
  formErrors.value = {}
  openDialog(event)
}

const openEdit = (row: MapPoint, event?: Event): void => {
  editing.value = row
  form.value = mapPointToForm(row)
  formErrors.value = {}
  openDialog(event)
}

/** Morph z przycisku do karty dialogu; bez animacji przy reduce-motion. */
const openDialog = (event?: Event): void => {
  const from = event?.currentTarget
  if (!(from instanceof HTMLElement) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    dialogOpen.value = true
    return
  }
  morph({
    from,
    to: () => document.querySelector<HTMLElement>('.map-point-dialog'),
    onToggle: () => (dialogOpen.value = true),
    waitFor: 320,
    duration: 240,
    tween: true,
    hideFromClone: true,
  })
}

const save = async (): Promise<void> => {
  const errors = validateMapPointForm(form.value)
  formErrors.value = errors
  if (Object.keys(errors).length > 0) return
  busy.value = true
  try {
    const payload = toMapPointPayload(form.value, pilgrimageId.value)
    const result = editing.value
      ? await session.repos.mapPoints.update(editing.value.id, payload)
      : await session.repos.mapPoints.create(payload)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    dialogOpen.value = false
    Notify.create({ type: 'positive', message: t('mapPoints.saved') })
    await fetchAll()
  } finally {
    busy.value = false
  }
}

const deleteOpen = ref(false)
const deleteTarget = ref<MapPoint | null>(null)
const deleteBusy = ref(false)

const askDelete = (row: MapPoint): void => {
  deleteTarget.value = row
  deleteOpen.value = true
}

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target) return
  deleteBusy.value = true
  try {
    const result = await session.repos.mapPoints.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('mapPoints.deleted') })
    await fetchAll()
  } finally {
    deleteBusy.value = false
  }
}

const err = (key: string): string => (formErrors.value[key] ? t(formErrors.value[key]) : '')
</script>

<template>
  <q-page padding>
    <div class="row q-col-gutter-sm q-mb-md">
      <div class="col-12 col-md-5">
        <q-input v-model="search" :label="t('mapPoints.search')" outlined dense clearable>
          <template #prepend><q-icon name="mdi-magnify" /></template>
        </q-input>
      </div>
      <div class="col-6 col-md-4">
        <q-select
          v-model="categoryFilter"
          :options="MAP_POINT_CATEGORIES.map((c) => ({ label: t(mapPointCategoryKey(c)), value: c }))"
          emit-value
          map-options
          :label="t('mapPoints.categoryFilter')"
          outlined
          dense
          clearable
        />
      </div>
      <div class="col-6 col-md-3 row justify-end">
        <q-btn
          flat
          dense
          no-caps
          color="primary"
          :label="t('participants.clearFilters')"
          @click="clearFilters"
        />
      </div>
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchAll" />
      </template>
    </q-banner>

    <q-banner
      v-if="!context.hasContext"
      dense
      class="bg-warning text-black q-mb-md"
      data-testid="admin-context-missing"
    >
      {{ t('context.missing') }}. {{ t('context.missingHint') }}
    </q-banner>

    <ListSkeleton v-if="loading && items.length === 0" :rows="3" />

    <EmptyState
      v-else-if="!loading && filtered.length === 0 && !error"
      icon="mdi-map-marker-off-outline"
      :title="t('common.empty')"
      :action-label="t('mapPoints.new')"
      @action="openNew()"
    />

    <div v-else>
      <q-card v-for="point in filtered" :key="point.id" flat bordered class="q-pa-md q-mb-sm">
        <div class="row items-start no-wrap q-gutter-sm">
          <div class="col">
            <div class="text-body1 text-weight-medium">{{ point.name }}</div>
            <div class="text-caption text-grey-7">
              {{ point.category ? t(mapPointCategoryKey(point.category)) + ' · ' : '' }}{{ point.lat }},
              {{ point.lng }}{{ point.distanceKm !== undefined ? ` · ${point.distanceKm} km` : '' }}
            </div>
          </div>
          <div class="column q-gutter-xs">
            <q-badge :color="point.isPublished ? 'positive' : 'grey-6'">
              {{ point.isPublished ? t('plan.published') : t('plan.unpublished') }}
            </q-badge>
            <q-btn
              flat
              no-caps
              size="sm"
              icon="mdi-pencil"
              :label="t('common.edit')"
              @click="openEdit(point, $event)"
            />
            <q-btn
              flat
              no-caps
              size="sm"
              icon="mdi-delete"
              color="negative"
              :label="t('common.delete')"
              @click="askDelete(point)"
            />
          </div>
        </div>
      </q-card>
    </div>

    <div class="page-actions-bottom">
      <q-btn
        color="primary"
        no-caps
        icon="mdi-plus"
        :label="t('mapPoints.new')"
        class="full-width"
        @click="openNew($event)"
      />
    </div>

    <q-dialog v-model="dialogOpen" persistent>
      <q-card class="map-point-dialog" style="min-width: 360px; max-width: 560px; width: 100%">
        <q-card-section>
          <div class="text-h6">{{ editing ? t('mapPoints.edit') : t('mapPoints.new') }}</div>
        </q-card-section>
        <q-card-section class="q-gutter-sm">
          <q-input
            v-model="form.name"
            :label="t('mapPoints.name')"
            :error="Boolean(formErrors.name)"
            :error-message="err('name')"
            outlined
            dense
          />
          <q-input
            v-model="form.description"
            :label="t('mapPoints.description')"
            outlined
            dense
            type="textarea"
          />
          <q-select
            v-model="form.category"
            :options="MAP_POINT_CATEGORIES.map((c) => ({ label: t(mapPointCategoryKey(c)), value: c }))"
            emit-value
            map-options
            :label="t('mapPoints.category')"
            outlined
            dense
          />
          <q-input
            v-model="coordinates"
            :label="t('mapPoints.coordinates')"
            :error="Boolean(formErrors.lat || formErrors.lng)"
            :error-message="err('lat') || err('lng')"
            outlined
            dense
            inputmode="decimal"
          />
          <q-input
            v-model="form.distanceKm"
            :label="t('mapPoints.distanceKm')"
            :error="Boolean(formErrors.distanceKm)"
            :error-message="err('distanceKm')"
            outlined
            dense
            inputmode="decimal"
          />
          <q-toggle v-model="form.isPublished" color="accent" :label="t('plan.published')" />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="dialogOpen = false" />
          <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="deleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section
          ><div class="text-h6">{{ t('mapPoints.deleteTitle') }}</div></q-card-section
        >
        <q-card-section>{{ t('mapPoints.deleteConfirm', { name: deleteTarget?.name }) }}</q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :loading="deleteBusy"
            @click="confirmDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-page>
</template>
