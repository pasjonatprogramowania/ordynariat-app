<script setup lang="ts">
/**
 * Lista modlitw aktywnej pielgrzymki (E3-08) - filtry, publikacja, usuwanie.
 * Edycja i tworzenie w `PrayerFormDialog`.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import { canPublishContent, prayerFormSchema, slugify } from '@ordynariat/shared'
import type { Prayer } from '@ordynariat/shared'
import PilgrimPrayerPreview from '@ordynariat/ui/PilgrimPrayerPreview.vue'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import { useProgressiveList } from '@/composables/useProgressiveList'
import PrayerFormDialog from '@/components/content/PrayerFormDialog.vue'
import ImportDialog from '@/components/ImportDialog.vue'
import { downloadCsv, toCsv } from '@/utils/csv'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import AdminMobileSort from '@/components/AdminMobileSort.vue'
import MoveDialog from '@/components/MoveDialog.vue'
import ReorderDialog from '@/components/ReorderDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'
import type { ReorderItem } from '@ordynariat/ui/ReorderList.vue'
import { nextSortOrder, persistSortOrder, sortByOrder } from '@/utils/reorder'

const { t } = useI18n()
const route = useRoute()
const context = useAdminContextStore()
const session = useAdminSessionStore()
const viewMode = useAdminViewModeStore()
const isPreview = computed(() => viewMode.isPreview)
/** Opiekun (ADR-0042) + podgląd pielgrzyma: read-only - akcje zapisu ukryte. */
const canEdit = computed(() => session.canEdit && !isPreview.value)

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const { rowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const pagination = ref({
  page: 1,
  rowsPerPage: rowsPerPage.value,
  rowsNumber: 0,
  sortBy: '',
  descending: false,
})

const items = ref<Prayer[]>([])
const { visibleItems, setSentinel, hasMore, reset: resetProgressive } = useProgressiveList(items)
/** Podgląd pielgrzyma: tylko treści opublikowane. */
const publishedPrayers = computed(() => items.value.filter((prayer) => prayer.isPublished))
const total = ref(0)
const loading = ref(false)
const error = ref('')
const search = ref('')
const categories = ref<string[]>([])
const categoryFilter = ref<string | null>(null)
const statusFilter = ref<'published' | 'draft' | null>(null)

const formOpen = ref(false)
const editTarget = ref<Prayer | null>(null)
const deleteOpen = ref(false)
const deleteTarget = ref<Prayer | null>(null)
const busyId = ref('')

/** Multi-select: zaznaczone = załadowane wiersze (jak w Uczestnikach). */
const selected = ref<Prayer[]>([])
const bulkBusy = ref(false)
const bulkDeleteOpen = ref(false)
const bulkPublishOpen = ref(false)
const moveOpen = ref(false)
const reorderOpen = ref(false)
const reorderLoading = ref(false)
const reorderSaving = ref(false)
const reorderRecords = ref<Prayer[]>([])
const reorderItems = computed<ReorderItem[]>(() =>
  reorderRecords.value.map((prayer) => ({ id: prayer.id, label: prayer.title })),
)

const allSelected = computed(() => items.value.length > 0 && selected.value.length >= items.value.length)

/** Etykieta publikacji zbiorczej wg stanu zaznaczenia. */
const publishLabel = computed(() =>
  selected.value.every((p) => p.isPublished) ? t('bulk.unpublish') : t('bulk.publish'),
)

const isSelected = (row: Prayer): boolean => selected.value.some((p) => p.id === row.id)

const toggleRow = (row: Prayer): void => {
  selected.value = isSelected(row) ? selected.value.filter((p) => p.id !== row.id) : [...selected.value, row]
}

const toggleSelectAll = (value: boolean): void => {
  selected.value = value ? [...items.value] : []
}

const statusOptions = computed(() => [
  { label: t('prayers.published'), value: 'published' as const },
  { label: t('prayers.draft'), value: 'draft' as const },
])

const columns = computed(() => [
  {
    name: 'title',
    label: t('prayers.prayerTitle'),
    field: 'title',
    align: 'left' as const,
    sortable: true,
  },
  {
    name: 'category',
    label: t('prayers.category'),
    field: 'category',
    align: 'left' as const,
    sortable: true,
  },
  { name: 'status', label: t('prayers.status'), field: 'isPublished', align: 'left' as const },
  { name: 'actions', label: t('common.actions'), field: 'id', align: 'right' as const },
])

const statusLabel = (row: Prayer): string => (row.isPublished ? t('prayers.published') : t('prayers.draft'))

/** Czy proweniencja pozwala opublikować rekord (ADR-0018). */
const canPublish = (row: Prayer): boolean => canPublishContent(row.provenance)

/** Sortowanie trafia do serwera, nie do q-table (PR-05). */
const sortParam = (): string =>
  pagination.value.sortBy
    ? `${pagination.value.descending ? '-' : ''}${pagination.value.sortBy}`
    : 'sort_order,title'

const fetchList = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  // Przeładowanie/filtr resetuje zaznaczenie (select-all = załadowane wiersze).
  selected.value = []
  resetProgressive()
  try {
    // Panel nie korzysta z cache treści - po imporcie rejestru lista musi być świeża.
    const load = () =>
      adminRepos.prayers.page(pilgrimageId.value, {
        page: pagination.value.page,
        perPage: pagination.value.rowsPerPage,
        ...(search.value.trim() ? { search: search.value.trim() } : {}),
        ...(categoryFilter.value ? { category: categoryFilter.value } : {}),
        ...(sortParam() ? { sort: sortParam() } : {}),
        ...(statusFilter.value
          ? {
              filter: statusFilter.value === 'published' ? 'is_published = true' : 'is_published != true',
            }
          : {}),
      })
    let result = await load()
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    const totalPages = result.data.totalPages ?? 0
    if (pagination.value.page > totalPages && totalPages > 0) {
      pagination.value.page = totalPages
      result = await load()
      if (!result.ok) {
        error.value = result.error.message || t('common.error')
        return
      }
    }
    items.value = result.data.items
    total.value = result.data.totalItems
    pagination.value.page = result.data.page
    pagination.value.rowsNumber = result.data.totalItems
  } finally {
    loading.value = false
  }
}

const loadCategories = async (): Promise<void> => {
  const result = await adminRepos.prayers.categories(pilgrimageId.value)
  if (result.ok) categories.value = result.data
}

const onRequest = (props: {
  pagination: { page: number; rowsPerPage: number; sortBy: string; descending: boolean }
}): void => {
  pagination.value = { ...pagination.value, ...props.pagination }
  void fetchList()
}

watch(pilgrimageId, () => resetProgressive())

let searchTimer = 0
watch([categoryFilter, statusFilter], () => {
  pagination.value.page = 1
  void fetchList()
})
watch(search, () => {
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    pagination.value.page = 1
    void fetchList()
  }, 300)
})

const openCreate = (): void => {
  editTarget.value = null
  formOpen.value = true
}

const openEdit = (row: Prayer): void => {
  editTarget.value = row
  formOpen.value = true
}

const openReorder = async (): Promise<void> => {
  if (!canEdit.value) return
  reorderOpen.value = true
  reorderLoading.value = true
  try {
    const result = await adminRepos.prayers.page(pilgrimageId.value, {
      page: 1,
      perPage: 500,
      sort: 'sort_order,title',
    })
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      reorderOpen.value = false
      return
    }
    reorderRecords.value = sortByOrder(result.data.items, (a, b) => a.title.localeCompare(b.title, 'pl'))
  } finally {
    reorderLoading.value = false
  }
}

const saveReorder = async (orderedIds: string[]): Promise<void> => {
  if (!canEdit.value || reorderSaving.value) return
  const prev = reorderRecords.value
  const byId = new Map(prev.map((prayer) => [prayer.id, prayer]))
  const next = orderedIds.map((id) => byId.get(id)).filter((prayer): prayer is Prayer => Boolean(prayer))
  if (next.length !== prev.length) return
  reorderSaving.value = true
  try {
    const result = await persistSortOrder(prev, next, (id, sortOrder, expectedUpdatedAt) =>
      adminRepos.prayers.update(id, { sortOrder }, { expectedUpdatedAt }),
    )
    if (!result.ok) {
      Notify.create({ type: 'negative', message: t('reorder.failed') })
      return
    }
    reorderOpen.value = false
    Notify.create({ type: 'positive', message: t('reorder.saved') })
    await fetchList()
  } finally {
    reorderSaving.value = false
  }
}

/** Publikacja/wycofanie - jedna flaga `isPublished`. */
const togglePublish = async (row: Prayer): Promise<void> => {
  busyId.value = row.id
  try {
    const result = await adminRepos.prayers.update(
      row.id,
      { isPublished: !row.isPublished },
      { expectedUpdatedAt: row.updatedAt },
    )
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    const index = items.value.findIndex((p) => p.id === row.id)
    if (index >= 0) items.value[index] = result.data
    Notify.create({ type: 'positive', message: t('prayers.saved') })
  } finally {
    busyId.value = ''
  }
}

const askDelete = (row: Prayer): void => {
  deleteTarget.value = row
  deleteOpen.value = true
}

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target) return
  busyId.value = target.id
  try {
    const result = await adminRepos.prayers.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    items.value = items.value.filter((p) => p.id !== target.id)
    total.value = Math.max(0, total.value - 1)
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('common.deleted') })
    await fetchList()
  } finally {
    busyId.value = ''
  }
}

const activeName = computed(() => context.available.find((p) => p.id === pilgrimageId.value)?.name ?? '')

/** Usuwanie zbiorcze - pętla po id, potwierdzenie z liczbą w QDialog. */
const confirmBulkDelete = async (): Promise<void> => {
  const targets = [...selected.value]
  if (targets.length === 0) return
  bulkBusy.value = true
  try {
    let failed = 0
    for (const prayer of targets) {
      const result = await adminRepos.prayers.remove(prayer.id)
      if (!result.ok) failed += 1
    }
    bulkDeleteOpen.value = false
    if (failed > 0) {
      Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    } else {
      Notify.create({ type: 'positive', message: t('bulk.deletedOk', { count: targets.length }) })
    }
    await fetchList()
  } finally {
    bulkBusy.value = false
  }
}

/** Publikacja zbiorcza - pętla BEZ expectedUpdatedAt (konflikty pojedyncze, nie zbiorcze). */
const confirmBulkPublish = async (): Promise<void> => {
  const targets = [...selected.value]
  if (targets.length === 0) return
  const target = !targets.every((p) => p.isPublished)
  bulkBusy.value = true
  try {
    let failed = 0
    for (const prayer of targets) {
      const result = await adminRepos.prayers.update(prayer.id, { isPublished: target })
      if (!result.ok) failed += 1
    }
    bulkPublishOpen.value = false
    if (failed > 0) {
      Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    } else {
      Notify.create({ type: 'positive', message: t('bulk.savedOk', { count: targets.length }) })
    }
    await fetchList()
  } finally {
    bulkBusy.value = false
  }
}

/** Przeniesienie zbiorcze - pętla update { pilgrimage } po save z MoveDialog. */
const onMoveSave = async (targetPilgrimageId: string): Promise<void> => {
  const targets = [...selected.value]
  if (targets.length === 0) return
  bulkBusy.value = true
  try {
    let failed = 0
    for (const prayer of targets) {
      const result = await adminRepos.prayers.update(prayer.id, { pilgrimage: targetPilgrimageId })
      if (!result.ok) failed += 1
    }
    if (failed > 0) {
      Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    } else {
      Notify.create({ type: 'positive', message: t('bulk.savedOk', { count: targets.length }) })
    }
    await fetchList()
  } finally {
    bulkBusy.value = false
  }
}

/* ------------------------- import CSV ------------------------- */

/** Kolumny importu = pola formularza modlitwy. */
const importOpen = ref(false)

const importColumns = computed(() => [
  { key: 'slug', label: t('prayers.slug'), required: false, format: 'slug (małe litery, myślniki)' },
  { key: 'title', label: t('prayers.prayerTitle'), required: true, format: 'tekst' },
  { key: 'category', label: t('prayers.category'), required: false, format: 'tekst' },
  { key: 'body', label: t('prayers.body'), required: true, format: 'tekst' },
])

const importExampleRow = ['ojcze-nasz', 'Ojcze nasz', 'Codzienne', 'Ojcze nasz, któryś jest w niebie']

/** Pusty slug uzupełniamy z tytułu; treść bez proweniencji ląduje jako szkic. */
const buildPrayerPayload = (row: Record<string, string>) => {
  const title = (row.title ?? '').trim()
  return {
    pilgrimage: pilgrimageId.value,
    slug: (row.slug ?? '').trim() || slugify(title),
    title,
    category: (row.category ?? '').trim() || undefined,
    body: (row.body ?? '').trim(),
    isPublished: false,
  }
}

const validateImportRow = (row: Record<string, string>): string | null => {
  const result = prayerFormSchema.safeParse(buildPrayerPayload(row))
  if (result.success) return null
  return result.error.issues[0]?.message ?? t('common.error')
}

/** Duplikat slugu serwer odrzuca - zwracamy skip z raportem, nigdy nie nadpisujemy. */
const importImportRow = async (row: Record<string, string>): Promise<{ ok: boolean; error?: string }> => {
  const result = await adminRepos.prayers.create(buildPrayerPayload(row))
  if (result.ok) return { ok: true }
  return { ok: false, error: result.error.message }
}

const onImported = async (): Promise<void> => {
  await Promise.all([fetchList(), loadCategories()])
}

/* ------------------------- eksport CSV ------------------------- */

/** Eksport w formacie importu (`;`, BOM, CRLF) - odwrotność importRow. */
const exportPrayers = async (): Promise<void> => {
  const result = await adminRepos.prayers.page(pilgrimageId.value, { page: 1, perPage: 500 })
  if (!result.ok) {
    Notify.create({ type: 'negative', message: result.error.message })
    return
  }
  const csv = toCsv(
    result.data.items.map((prayer) => ({
      slug: prayer.slug,
      title: prayer.title,
      category: prayer.category ?? '',
      body: prayer.body,
    })),
    importColumns.value.map((column) => ({ key: column.key, label: column.label })),
  )
  const saved = await downloadCsv(`modlitwy-${pilgrimageId.value}.csv`, csv)
  if (!saved) {
    Notify.create({ type: 'warning', message: t('consents.exportUnavailable') })
    return
  }
  Notify.create({
    type: 'positive',
    message: t('participants.exported', { count: result.data.items.length }),
  })
}

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  await Promise.all([fetchList(), loadCategories()])
})

useRefreshOnResume(() => {
  if (!formOpen.value) return fetchList()
})
</script>

<template>
  <div class="q-layout-padding">
    <p class="text-body2 text-grey-7 q-mb-md">{{ t('context.label') }}: {{ activeName }}</p>

    <div class="row q-col-gutter-sm q-mb-md items-center">
      <div class="col-12 col-md-6">
        <q-input
          v-model="search"
          :label="t('common.search')"
          outlined
          dense
          clearable
          data-testid="admin-prayers-search"
        >
          <template #prepend><q-icon name="mdi-magnify" /></template>
        </q-input>
      </div>
      <div class="col-6 col-md-3">
        <q-select
          v-model="categoryFilter"
          :options="categories"
          :label="t('prayers.category')"
          outlined
          dense
          clearable
        />
      </div>
      <div v-if="!isPreview" class="col-6 col-md-3">
        <q-select
          v-model="statusFilter"
          :options="statusOptions"
          emit-value
          map-options
          :label="t('prayers.status')"
          outlined
          dense
          clearable
        />
      </div>
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="fetchList" />
      </template>
    </q-banner>

    <template v-if="!isPreview">
      <div v-if="isGrid" class="row items-center justify-between q-gutter-sm q-mb-sm">
        <q-checkbox
          :model-value="allSelected"
          :label="t('common.selectAll')"
          data-testid="admin-prayers-select-all"
          style="min-height: 44px"
          @update:model-value="toggleSelectAll"
        />
        <AdminMobileSort
          :columns="columns"
          :sort-by="pagination.sortBy"
          :descending="pagination.descending"
          @change="
            (s) =>
              onRequest({
                pagination: { ...pagination, page: 1, sortBy: s.sortBy, descending: s.descending },
              })
          "
        />
      </div>

      <BulkActionsBar
        v-if="canEdit"
        :count="selected.length"
        show-assign
        show-publish
        :publish-label="publishLabel"
        @delete="bulkDeleteOpen = true"
        @assign="moveOpen = true"
        @publish="bulkPublishOpen = true"
      />

      <div class="utd-admin-bar">
        <q-btn
          v-if="canEdit"
          color="primary"
          no-caps
          icon="mdi-plus"
          :label="t('prayers.create')"
          class="utd-admin-bar__button"
          @click="openCreate"
        />
        <q-btn
          v-if="canEdit && total > 1"
          outline
          color="primary"
          no-caps
          icon="mdi-swap-vertical"
          :label="t('reorder.button')"
          class="utd-admin-bar__button"
          data-testid="admin-prayers-reorder-open"
          style="min-height: 44px"
          @click="openReorder"
        />
        <div class="utd-admin-bar__io">
          <q-btn
            v-if="canEdit"
            outline
            color="primary"
            no-caps
            icon="mdi-upload"
            :label="t('common.import')"
            class="utd-admin-bar__button"
            data-testid="admin-prayers-import-open"
            style="min-height: 44px"
            @click="importOpen = true"
          />
          <q-btn
            outline
            color="primary"
            no-caps
            icon="mdi-download"
            :label="t('common.export')"
            class="utd-admin-bar__button"
            data-testid="admin-prayers-export"
            style="min-height: 44px"
            @click="exportPrayers"
          />
        </div>
      </div>

      <q-table
        v-model:pagination="pagination"
        v-model:selected="selected"
        selection="multiple"
        separator="horizontal"
        :rows="visibleItems"
        :columns="columns"
        row-key="id"
        :grid="isGrid"
        :rows-per-page-options="rowsPerPageOptions"
        :rows-number="total"
        :loading="loading"
        binary-state-sort
        data-testid="admin-prayers-list"
        :no-data-label="t('prayers.empty')"
        @request="onRequest"
      >
        <template #body-cell-status="props">
          <q-td :props="props">
            <q-badge :color="props.row.isPublished ? 'positive' : 'grey-6'">
              {{ statusLabel(props.row) }}
            </q-badge>
            <q-badge v-if="!canPublish(props.row)" color="warning" text-color="black" class="q-ml-sm">
              {{ t('common.requiresReview') }}
              <q-tooltip>{{ t('common.requiresReviewHint') }}</q-tooltip>
            </q-badge>
          </q-td>
        </template>
        <template #body-cell-actions="props">
          <q-td :props="props" class="text-right">
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              icon="mdi-pencil"
              :label="t('common.edit')"
              :aria-label="t('common.edit')"
              style="min-height: 44px"
              @click="openEdit(props.row)"
            />
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              :icon="props.row.isPublished ? 'mdi-eye-off' : 'mdi-eye'"
              :label="props.row.isPublished ? t('prayers.unpublish') : t('prayers.publish')"
              :aria-label="props.row.isPublished ? t('prayers.unpublish') : t('prayers.publish')"
              :disable="!props.row.isPublished && !canPublish(props.row)"
              :loading="busyId === props.row.id"
              style="min-height: 44px"
              data-testid="admin-prayer-publish"
              @click="togglePublish(props.row)"
            />
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              icon="mdi-delete"
              color="negative"
              :label="t('common.delete')"
              :aria-label="t('common.delete')"
              style="min-height: 44px"
              @click="askDelete(props.row)"
            />
          </q-td>
        </template>
        <template #item="props">
          <ResponsiveTableCard :title="props.row.title">
            <template #select>
              <q-checkbox
                :model-value="isSelected(props.row)"
                :aria-label="t('common.selectAll')"
                data-testid="admin-prayer-select"
                style="min-width: 44px; min-height: 44px"
                @update:model-value="toggleRow(props.row)"
              />
            </template>
            <div class="rtc-field">
              <span class="rtc-label">{{ t('prayers.category') }}</span>
              <span class="rtc-value">{{ props.row.category || '—' }}</span>
            </div>
            <div class="rtc-field">
              <span class="rtc-label">{{ t('prayers.status') }}</span>
              <span class="rtc-value">
                <q-badge :color="props.row.isPublished ? 'positive' : 'grey-6'">
                  {{ statusLabel(props.row) }}
                </q-badge>
                <q-badge v-if="!canPublish(props.row)" color="warning" text-color="black" class="q-ml-sm">
                  {{ t('common.requiresReview') }}
                </q-badge>
              </span>
            </div>
            <template #actions>
              <q-btn
                v-if="canEdit"
                flat
                no-caps
                color="primary"
                icon="mdi-pencil"
                :label="t('common.edit')"
                @click="openEdit(props.row)"
              />
              <q-btn
                v-if="canEdit"
                flat
                no-caps
                color="primary"
                :icon="props.row.isPublished ? 'mdi-eye-off' : 'mdi-eye'"
                :label="props.row.isPublished ? t('prayers.unpublish') : t('prayers.publish')"
                :disable="!props.row.isPublished && !canPublish(props.row)"
                :loading="busyId === props.row.id"
                @click="togglePublish(props.row)"
              />
              <q-btn
                v-if="canEdit"
                flat
                no-caps
                color="negative"
                icon="mdi-delete"
                :label="t('common.delete')"
                @click="askDelete(props.row)"
              />
            </template>
          </ResponsiveTableCard>
        </template>
      </q-table>
      <div v-if="hasMore" :ref="setSentinel" aria-hidden="true" class="q-mt-sm">
        <q-skeleton type="rect" height="56px" />
      </div>
      <div class="lt-md q-py-xl" aria-hidden="true" />

      <PrayerFormDialog
        v-if="canEdit"
        v-model="formOpen"
        :pilgrimage-id="pilgrimageId"
        :prayer="editTarget"
        :default-sort-order="Math.max(nextSortOrder(items), total)"
        @saved="fetchList"
      />

      <ReorderDialog
        v-if="canEdit"
        v-model="reorderOpen"
        :title="t('reorder.title')"
        :items="reorderItems"
        :loading="reorderLoading"
        :saving="reorderSaving"
        @save="saveReorder"
      />

      <ImportDialog
        v-if="canEdit"
        v-model="importOpen"
        :title="t('prayers.title')"
        template-filename="modlitwy-wzor.csv"
        :columns="importColumns"
        :example-row="importExampleRow"
        :validate-row="validateImportRow"
        :import-row="importImportRow"
        @imported="onImported"
      />

      <MoveDialog
        v-if="canEdit"
        v-model="moveOpen"
        :title="`${t('bulk.moveTitle')} (${selected.length})`"
        @save="onMoveSave"
      />

      <q-dialog v-model="bulkDeleteOpen" persistent data-testid="bulk-delete-dialog">
        <q-card style="min-width: 360px; max-width: 480px">
          <q-card-section>
            <div class="text-h6">{{ t('bulk.deleteTitle') }}</div>
          </q-card-section>
          <q-card-section>{{ t('bulk.deleteConfirm', { count: selected.length }) }}</q-card-section>
          <q-card-actions align="right">
            <q-btn
              flat
              no-caps
              :label="t('common.cancel')"
              data-testid="bulk-delete-cancel"
              style="min-height: 44px"
              @click="bulkDeleteOpen = false"
            />
            <q-btn
              color="negative"
              no-caps
              :label="t('bulk.delete')"
              :loading="bulkBusy"
              data-testid="bulk-delete-confirm"
              style="min-height: 44px"
              @click="confirmBulkDelete"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <q-dialog v-model="bulkPublishOpen" persistent data-testid="bulk-publish-dialog">
        <q-card style="min-width: 360px; max-width: 480px">
          <q-card-section>
            <div class="text-h6">{{ publishLabel }}</div>
          </q-card-section>
          <q-card-section
            >{{ t('bulk.selected', { count: selected.length }) }} — {{ publishLabel }}?</q-card-section
          >
          <q-card-actions align="right">
            <q-btn
              flat
              no-caps
              :label="t('common.cancel')"
              data-testid="bulk-publish-cancel"
              style="min-height: 44px"
              @click="bulkPublishOpen = false"
            />
            <q-btn
              color="primary"
              no-caps
              :label="publishLabel"
              :loading="bulkBusy"
              data-testid="bulk-publish-confirm"
              style="min-height: 44px"
              @click="confirmBulkPublish"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <q-dialog v-model="deleteOpen" persistent>
        <q-card style="min-width: 360px; max-width: 480px">
          <q-card-section>
            <div class="text-h6">{{ t('common.delete') }}</div>
          </q-card-section>
          <q-card-section>{{ t('common.confirm') }}: {{ deleteTarget?.title }}</q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
            <q-btn
              color="negative"
              no-caps
              :label="t('common.delete')"
              :loading="Boolean(busyId)"
              @click="confirmDelete"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>
    </template>

    <template v-else>
      <PilgrimPrayerPreview
        :prayers="publishedPrayers"
        :loading="loading"
        :empty-title="t('prayers.empty')"
      />
    </template>
  </div>
</template>
