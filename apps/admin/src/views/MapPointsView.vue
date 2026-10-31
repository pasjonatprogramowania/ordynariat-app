<script setup lang="ts">
/** Punkty mapy (E3-10): tabela punktów + podgląd na mapie Leaflet, CRUD z potwierdzeniem. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import L from 'leaflet'
import type { Map as LeafletMap } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { MapPoint } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import MapPointFormDialog from '@/components/content/MapPointFormDialog.vue'

const { t } = useI18n()
const route = useRoute()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const points = ref<MapPoint[]>([])
const loading = ref(false)
const error = ref('')
const busy = ref(false)

const columns = computed(() => [
  { name: 'name', label: t('mapPoints.name'), field: 'name', align: 'left' as const },
  { name: 'category', label: t('mapPoints.category'), field: 'category', align: 'left' as const },
  { name: 'distanceKm', label: t('mapPoints.distanceKm'), field: 'distanceKm', align: 'left' as const },
  { name: 'published', label: t('mapPoints.published'), field: 'isPublished', align: 'left' as const },
  { name: 'actions', label: t('common.actions'), field: 'id', align: 'right' as const },
])

const mapEl = ref<HTMLDivElement | null>(null)
let map: LeafletMap | null = null
let markersLayer: L.LayerGroup | null = null

/** Markery zawsze z bieżącej listy - jedno miejsce synchronizacji z tabelą. */
const syncMarkers = (): void => {
  if (!map) return
  markersLayer?.clearLayers()
  if (!markersLayer) {
    markersLayer = L.layerGroup().addTo(map)
  }
  for (const point of points.value) {
    L.marker([point.lat, point.lng]).bindPopup(point.name).addTo(markersLayer)
  }
  if (points.value.length > 0) {
    const bounds = L.latLngBounds(points.value.map((p) => [p.lat, p.lng] as [number, number]))
    map.fitBounds(bounds, { padding: [24, 24] })
  }
}

const fetchAll = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    const result = await session.repos.mapPoints.list(pilgrimageId.value)
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    points.value = result.data
    syncMarkers()
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  if (mapEl.value) {
    map = L.map(mapEl.value).setView([52.23, 21.01], 10)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map)
  }
  await fetchAll()
})

onBeforeUnmount(() => {
  map?.remove()
  map = null
  markersLayer = null
})

const categoryLabel = (point: MapPoint): string =>
  point.category ? t(`mapPoints.categories.${point.category}`) : t('mapPoints.categories.other')

/* ------------------------- tworzenie / edycja ------------------------- */

const formOpen = ref(false)
const formTarget = ref<MapPoint | null>(null)

const openCreate = (): void => {
  formTarget.value = null
  formOpen.value = true
}

const openEdit = (point: MapPoint): void => {
  formTarget.value = point
  formOpen.value = true
}

/* ------------------------- usuwanie z potwierdzeniem nazwy ------------------------- */

const deleteOpen = ref(false)
const deleteTarget = ref<MapPoint | null>(null)
const deleteConfirm = ref('')

const askDelete = (point: MapPoint): void => {
  deleteTarget.value = point
  deleteConfirm.value = ''
  deleteOpen.value = true
}

const deleteMismatch = computed(() => deleteConfirm.value.trim() !== (deleteTarget.value?.name ?? ''))

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target || deleteMismatch.value) return
  busy.value = true
  try {
    const result = await session.repos.mapPoints.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('mapPoints.removed') })
    await fetchAll()
  } finally {
    busy.value = false
  }
}

const activeName = computed(() => context.available.find((p) => p.id === pilgrimageId.value)?.name ?? '')
</script>

<template>
  <q-page padding>
    <div class="row items-center q-gutter-sm q-mb-md">
      <h1 class="text-h5 q-my-none col">{{ t('mapPoints.title') }} — {{ activeName || pilgrimageId }}</h1>
      <q-btn color="primary" no-caps :label="t('mapPoints.create')" @click="openCreate" />
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchAll" />
      </template>
    </q-banner>

    <q-banner v-if="!context.hasContext" dense class="bg-warning text-black q-mb-md">
      {{ t('context.missing') }}. {{ t('context.missingHint') }}
    </q-banner>

    <div ref="mapEl" style="height: 320px" class="q-mb-md" />

    <q-table
      separator="horizontal"
      :rows="points"
      :columns="columns"
      row-key="id"
      :loading="loading"
      data-testid="admin-mappoints-table"
      :no-data-label="t('mapPoints.empty')"
    >
      <template #body-cell-category="props">
        <q-td :props="props">{{ categoryLabel(props.row) }}</q-td>
      </template>
      <template #body-cell-published="props">
        <q-td :props="props">
          <q-badge :color="props.row.isPublished ? 'positive' : 'grey-6'">
            {{ props.row.isPublished ? t('mapPoints.published') : t('common.no') }}
          </q-badge>
        </q-td>
      </template>
      <template #body-cell-actions="props">
        <q-td :props="props" class="text-right">
          <q-btn
            flat
            dense
            round
            icon="mdi-pencil"
            :aria-label="t('common.edit')"
            @click="openEdit(props.row)"
          />
          <q-btn
            flat
            dense
            round
            icon="mdi-delete"
            color="negative"
            :aria-label="t('common.delete')"
            @click="askDelete(props.row)"
          />
        </q-td>
      </template>
    </q-table>

    <MapPointFormDialog
      v-model="formOpen"
      :pilgrimage-id="pilgrimageId"
      :point="formTarget"
      @saved="fetchAll"
    />

    <q-dialog v-model="deleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('mapPoints.removeTitle') }}</div>
        </q-card-section>
        <q-card-section class="q-gutter-sm">
          <p>{{ t('mapPoints.removeConfirm', { name: deleteTarget?.name }) }}</p>
          <q-input
            v-model="deleteConfirm"
            :label="t('mapPoints.name')"
            outlined
            dense
            :error="deleteConfirm.length > 0 && deleteMismatch"
            :error-message="t('validation.confirmation')"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :disable="deleteMismatch"
            :loading="busy"
            @click="confirmDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-page>
</template>
