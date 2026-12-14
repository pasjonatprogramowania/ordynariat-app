<script setup lang="ts">
/**
 * Nagrania audio w panelu organizatora (ADR-0069): kategorie, wgrywanie, status konwersji,
 * ponawianie błędów, kolejność i zaznaczanie wielu nagrań (wzorzec ParticipantsView, AGENTS §8.5).
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify, useQuasar } from 'quasar'
import type { Recording, RecordingCategory } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'
import { uploadRecordings } from '@/features/recordings/uploadRecordings'

/** Co ile sekund odświeżać listę, gdy któreś nagranie czeka na konwersję lub jest w toku. */
const POLL_INTERVAL_MS = 5000

const { t } = useI18n()
const context = useAdminContextStore()
const session = useAdminSessionStore()
const viewMode = useAdminViewModeStore()
const $q = useQuasar()
// Karty zastępują tabelę także na tabletach: tabela z pięcioma akcjami nie mieści się w kolumnie 8/12.
const isGrid = computed(() => $q.screen.lt.lg)
/** Podgląd pielgrzyma jest read-only - akcje zapisu są ukryte. */
const canEdit = computed(() => session.canEdit && !viewMode.isPreview)
const pilgrimageId = computed(() => context.activeId)

const categories = ref<RecordingCategory[]>([])
/** Nagrania pogrupowane po `category.id`. */
const recordingsByCategory = ref<Record<string, Recording[]>>({})
const selectedCategoryId = ref<string | null>(null)
const loading = ref(false)
const error = ref('')
/** Numer żądania - odpowiedź starej pielgrzymki nie nadpisze nowej listy. */
let loadRequest = 0
const selected = ref<Recording[]>([])
const pendingFiles = ref<File[]>([])
const uploading = ref(false)
/** Blokada przestawiania kolejności - dwa szybkie kliknięcia nie mogą wysłać sprzecznych zapisów. */
const sortBusy = ref(false)

/** Kategorie wspólne (`pilgrimage` puste) zarządza wyłącznie superadmin (ADR-0069 pkt 4). */
const isSuperadmin = computed(() => session.isSuperadmin === true)
const selectedCategory = computed(
  () => categories.value.find((category) => category.id === selectedCategoryId.value) ?? null,
)
const canUploadSelected = computed(
  () =>
    Boolean(selectedCategory.value) && (isSuperadmin.value || Boolean(selectedCategory.value?.pilgrimage)),
)
const canManageCategory = (category: RecordingCategory): boolean =>
  canEdit.value && (Boolean(category.pilgrimage) || isSuperadmin.value)
const canManageRecordings = computed(
  () => canEdit.value && (isSuperadmin.value || Boolean(selectedCategory.value?.pilgrimage)),
)

const categoryDialog = ref(false)
const categoryEditing = ref<RecordingCategory | null>(null)
const categoryName = ref('')
const categoryShared = ref(false)
const categoryDeleteTarget = ref<RecordingCategory | null>(null)
const bulkDialog = ref(false)
/** Pojedyncze usunięcie nie może współdzielić `selected` - anulowanie nie może otwierać paska zbiorczego. */
const deleteTarget = ref<Recording | null>(null)
const bulkBusy = ref(false)

const byOrder = (a: { sortOrder?: number }, b: { sortOrder?: number }): number =>
  (a.sortOrder ?? 0) - (b.sortOrder ?? 0)

const recordings = computed<Recording[]>(() =>
  [...(recordingsByCategory.value[selectedCategoryId.value ?? ''] ?? [])].sort(byOrder),
)

const countOf = (categoryId: string): number => recordingsByCategory.value[categoryId]?.length ?? 0

/** Zaznaczenie wszystkich ZAŁADOWANYCH wierszy bieżącej kategorii (bez dociągania bazy). */
const allSelected = computed({
  get: () => recordings.value.length > 0 && selected.value.length === recordings.value.length,
  set: (value: boolean) => {
    selected.value = value ? [...recordings.value] : []
  },
})

const isSelected = (row: Recording): boolean => selected.value.some((item) => item.id === row.id)

const toggleRow = (row: Recording, value: boolean): void => {
  selected.value = value
    ? [...selected.value.filter((item) => item.id !== row.id), row]
    : selected.value.filter((item) => item.id !== row.id)
}

/** Treść potwierdzenia: pojedyncze nagranie podaje tytuł, zaznaczone wiele - liczbę. */
const deleteMessage = computed<string>(() =>
  deleteTarget.value
    ? t('recordings.deleteRecordingConfirm', { title: deleteTarget.value.title })
    : t('bulk.deleteConfirm', { count: selected.value.length }),
)
const deleteTitle = computed<string>(() =>
  deleteTarget.value ? t('recordings.deleteRecording') : t('bulk.deleteTitle'),
)

const hasPending = computed(() =>
  Object.values(recordingsByCategory.value).some((list) =>
    list.some((recording) => recording.status === 'pending' || recording.status === 'processing'),
  ),
)

const columns = computed(() => [
  {
    name: 'title',
    label: t('recordings.titleColumn'),
    field: 'title',
    align: 'left' as const,
    style: 'width: 40%',
  },
  {
    name: 'status',
    label: t('recordings.statusColumn'),
    field: 'status',
    align: 'left' as const,
    style: 'width: 20%',
  },
  {
    name: 'actions',
    label: t('recordings.actionsColumn'),
    field: 'id',
    align: 'right' as const,
    style: 'width: 40%',
  },
])

const statusColor = (status: Recording['status']): string =>
  ({ pending: 'grey-7', processing: 'info', ready: 'positive', failed: 'negative' })[status]

const notify = (type: 'positive' | 'negative' | 'warning', message: string): void => {
  Notify.create({ type, message })
}

/** Wczytuje kategorie i nagrania wszystkich kategorii pielgrzymki, z pominięciem cache. */
const loadAll = async (silent = false): Promise<void> => {
  const id = pilgrimageId.value
  if (!id) return
  const request = ++loadRequest
  if (!silent) loading.value = true
  error.value = ''
  try {
    const result = await adminRepos.recordings.listCategories(id, { fresh: true })
    if (request !== loadRequest) return
    if (!result.ok) {
      error.value = result.error.message || t('recordings.failed')
      return
    }
    categories.value = [...result.data].sort(byOrder)
    const lists = await Promise.all(
      categories.value.map((category) => adminRepos.recordings.listRecordings(category.id, { fresh: true })),
    )
    if (request !== loadRequest) return
    const next: Record<string, Recording[]> = {}
    categories.value.forEach((category, index) => {
      const list = lists[index]
      next[category.id] = list?.ok ? list.data : []
    })
    recordingsByCategory.value = next
    if (!categories.value.some((category) => category.id === selectedCategoryId.value)) {
      selectedCategoryId.value = categories.value[0]?.id ?? null
    }
    // Zaznaczenie nie może wskazywać rekordów, których już nie ma po odświeżeniu.
    const visibleIds = new Set(Object.values(next).flatMap((rows) => rows.map((row) => row.id)))
    selected.value = selected.value.filter((recording) => visibleIds.has(recording.id))
  } finally {
    if (request === loadRequest && !silent) loading.value = false
  }
}

watch(selectedCategoryId, () => {
  selected.value = []
})

const openCategoryDialog = (category?: RecordingCategory): void => {
  categoryEditing.value = category ?? null
  categoryName.value = category?.name ?? ''
  categoryShared.value = category ? !category.pilgrimage : false
  categoryDialog.value = true
}

const saveCategory = async (): Promise<void> => {
  const name = categoryName.value.trim()
  if (!name) {
    notify('negative', t('recordings.nameRequired'))
    return
  }
  if (name.length > 200) {
    notify('negative', t('recordings.nameTooLong'))
    return
  }
  if (categoryShared.value && !isSuperadmin.value) {
    notify('negative', t('recordings.sharedSuperadminOnly'))
    return
  }
  const editing = categoryEditing.value
  const result = editing
    ? await adminRepos.recordings.updateCategory(
        editing.id,
        { name },
        { expectedUpdatedAt: editing.updatedAt },
      )
    : await adminRepos.recordings.createCategory({
        name,
        pilgrimage: categoryShared.value ? undefined : pilgrimageId.value,
      })
  if (!result.ok) {
    notify('negative', result.error.message || t('recordings.failed'))
    return
  }
  categoryDialog.value = false
  notify('positive', t('recordings.saved'))
  await loadAll()
}

const confirmDeleteCategory = async (): Promise<void> => {
  const target = categoryDeleteTarget.value
  categoryDeleteTarget.value = null
  if (!target) return
  const result = await adminRepos.recordings.removeCategory(target.id)
  if (!result.ok) {
    notify('negative', result.error.message || t('recordings.failed'))
    return
  }
  notify('positive', t('recordings.saved'))
  await loadAll()
}

type Update = (id: string, sortOrder: number, expectedUpdatedAt?: string) => Promise<{ ok: boolean }>

/** Przesuwa pozycję o jedno miejsce i zapisuje spójne `sortOrder` dla całej listy. */
const swapWithNeighbour = async (
  list: Array<{ id: string; updatedAt?: string }>,
  index: number,
  direction: -1 | 1,
  update: Update,
): Promise<void> => {
  if (sortBusy.value) return
  const target = index + direction
  if (!list[index] || !list[target]) return
  const reordered = [...list]
  const moved = reordered.splice(index, 1)[0]
  if (!moved) return
  reordered.splice(target, 0, moved)
  sortBusy.value = true
  try {
    for (let position = 0; position < reordered.length; position += 1) {
      const item = reordered[position]
      if (!item || item.id === list[position]?.id) continue
      const result = await update(item.id, position, item.updatedAt)
      if (!result.ok) {
        notify('negative', t('recordings.failed'))
        break
      }
    }
    await loadAll(true)
  } finally {
    sortBusy.value = false
  }
}

const moveRecording = (index: number, direction: -1 | 1): Promise<void> =>
  swapWithNeighbour(recordings.value, index, direction, (id, sortOrder, expectedUpdatedAt) =>
    adminRepos.recordings.updateRecording(id, { sortOrder }, { expectedUpdatedAt }),
  )

const moveCategory = (index: number, direction: -1 | 1): Promise<void> =>
  swapWithNeighbour(categories.value, index, direction, (id, sortOrder, expectedUpdatedAt) =>
    adminRepos.recordings.updateCategory(id, { sortOrder }, { expectedUpdatedAt }),
  )

const retry = async (recording: Recording): Promise<void> => {
  const result = await adminRepos.recordings.retry(recording.id)
  notify(result.ok ? 'positive' : 'negative', result.ok ? t('recordings.saved') : t('recordings.failed'))
  await loadAll()
}

const editDialog = ref(false)
const editTarget = ref<Recording | null>(null)
const editTitle = ref('')
const editDescription = ref('')

const openEdit = (recording: Recording): void => {
  editTarget.value = recording
  editTitle.value = recording.title
  editDescription.value = recording.description ?? ''
  editDialog.value = true
}

const saveEdit = async (): Promise<void> => {
  const target = editTarget.value
  const title = editTitle.value.trim()
  const description = editDescription.value.trim()
  if (!target) return
  if (!title) {
    notify('negative', t('recordings.titleRequired'))
    return
  }
  if (title.length > 200) {
    notify('negative', t('recordings.titleTooLong'))
    return
  }
  if (description.length > 1000) {
    notify('negative', t('recordings.descriptionTooLong'))
    return
  }
  const result = await adminRepos.recordings.updateRecording(
    target.id,
    {
      title,
      description,
    },
    { expectedUpdatedAt: target.updatedAt },
  )
  if (!result.ok) {
    notify('negative', result.error.message || t('recordings.failed'))
    return
  }
  editDialog.value = false
  notify('positive', t('recordings.saved'))
  await loadAll()
}

const deleteSelected = async (): Promise<void> => {
  bulkDialog.value = false
  if (bulkBusy.value) return
  bulkBusy.value = true
  const targets = deleteTarget.value ? [deleteTarget.value] : [...selected.value]
  let failed = 0
  try {
    for (const recording of targets) {
      const result = await adminRepos.recordings.removeRecording(recording.id)
      if (!result.ok) failed += 1
    }
  } finally {
    bulkBusy.value = false
    deleteTarget.value = null
  }
  selected.value = []
  if (failed > 0) notify('negative', t('bulk.failed', { count: failed }))
  await loadAll(true)
}

const askDeleteOne = (recording: Recording): void => {
  deleteTarget.value = recording
  bulkDialog.value = true
}

const upload = async (): Promise<void> => {
  if (uploading.value) return
  const categoryId = selectedCategoryId.value
  if (!categoryId || pendingFiles.value.length === 0) return
  uploading.value = true
  try {
    const nextSortOrder = recordings.value.reduce((max, r) => Math.max(max, (r.sortOrder ?? 0) + 1), 0)
    const outcomes = await uploadRecordings(adminRepos.recordings, categoryId, pendingFiles.value, {
      nextSortOrder,
    })
    const failedOutcomes = outcomes.filter((outcome) => outcome.status === 'failed')
    notify(
      failedOutcomes.length > 0 ? 'warning' : 'positive',
      t('recordings.uploadDone', {
        ok: outcomes.length - failedOutcomes.length,
        failed: failedOutcomes.length,
      }),
    )
    if (failedOutcomes.length > 0) {
      notify(
        'negative',
        t('recordings.uploadFailures', {
          files: failedOutcomes.map((outcome) => outcome.fileName).join(', '),
        }),
      )
    }
    pendingFiles.value = []
    await loadAll(true)
  } finally {
    uploading.value = false
  }
}

let pollTimer: ReturnType<typeof setInterval> | undefined

onMounted(() => {
  void loadAll()
  pollTimer = setInterval(() => {
    if (hasPending.value) void loadAll(true)
  }, POLL_INTERVAL_MS)
})

onBeforeUnmount(() => {
  if (pollTimer !== undefined) clearInterval(pollTimer)
})
</script>

<template>
  <div class="q-pa-md" data-testid="admin-recordings-page">
    <h1 class="text-h5 q-mb-md">{{ t('recordings.title') }}</h1>

    <q-banner v-if="!context.hasContext" class="bg-warning text-white q-mb-md">{{
      t('context.required')
    }}</q-banner>
    <q-banner
      v-if="error"
      class="bg-negative text-white q-mb-md"
      role="alert"
      data-testid="admin-recordings-error"
    >
      {{ error }}
    </q-banner>

    <div class="utd-admin-bar">
      <q-btn
        v-if="canEdit"
        unelevated
        no-caps
        color="primary"
        class="utd-admin-bar__button"
        icon="mdi-plus"
        :label="t('recordings.addCategory')"
        :disable="!context.hasContext"
        data-testid="admin-recording-category-add"
        @click="openCategoryDialog()"
      />
    </div>

    <div class="row q-col-gutter-lg">
      <section class="col-12 col-md-4">
        <h2 class="text-subtitle1 text-weight-bold q-mb-sm">{{ t('recordings.categories') }}</h2>
        <p v-if="!loading && categories.length === 0" class="text-body2 text-grey-7">
          {{ t('recordings.noCategories') }}
        </p>
        <q-list bordered separator data-testid="admin-recording-categories">
          <q-item
            v-for="(category, index) in categories"
            :key="category.id"
            :active="category.id === selectedCategoryId"
            :data-testid="`admin-recording-category-${category.id}`"
          >
            <q-item-section>
              <q-btn
                flat
                no-caps
                align="left"
                class="category-select full-width touch-target"
                :aria-pressed="category.id === selectedCategoryId ? 'true' : 'false'"
                :data-testid="`admin-recording-category-select-${category.id}`"
                @click="selectedCategoryId = category.id"
              >
                <span class="column items-start">
                  <span class="text-body1">{{ category.name }}</span>
                  <span class="text-caption">
                    {{ t('recordings.categoryCount', { count: countOf(category.id) }, countOf(category.id)) }}
                  </span>
                </span>
              </q-btn>
            </q-item-section>
            <q-item-section v-if="canManageCategory(category)" side>
              <div class="row">
                <q-btn
                  flat
                  round
                  class="touch-target"
                  icon="mdi-chevron-up"
                  :disable="index === 0"
                  :aria-label="t('recordings.moveUp')"
                  :data-testid="`admin-recording-category-move-up-${category.id}`"
                  @click.stop="moveCategory(index, -1)"
                />
                <q-btn
                  flat
                  round
                  class="touch-target"
                  icon="mdi-chevron-down"
                  :disable="index === categories.length - 1"
                  :aria-label="t('recordings.moveDown')"
                  :data-testid="`admin-recording-category-move-down-${category.id}`"
                  @click.stop="moveCategory(index, 1)"
                />
                <q-btn
                  flat
                  round
                  class="touch-target"
                  icon="mdi-pencil-outline"
                  :aria-label="t('recordings.renameCategory')"
                  :data-testid="`admin-recording-category-edit-${category.id}`"
                  @click.stop="openCategoryDialog(category)"
                />
                <q-btn
                  flat
                  round
                  class="touch-target"
                  icon="mdi-delete-outline"
                  :disable="countOf(category.id) > 0"
                  :aria-label="
                    countOf(category.id) > 0
                      ? t('recordings.deleteCategoryBlocked', { count: countOf(category.id) })
                      : t('recordings.deleteCategory')
                  "
                  :data-testid="`admin-recording-category-delete-${category.id}`"
                  @click.stop="categoryDeleteTarget = category"
                />
              </div>
            </q-item-section>
          </q-item>
        </q-list>
      </section>

      <section class="col-12 col-md-8" data-testid="admin-recordings-panel">
        <div v-if="canEdit && selectedCategoryId && canUploadSelected" class="q-mb-md">
          <q-file
            v-model="pendingFiles"
            multiple
            filled
            accept="audio/*,.wav,.flac,.ogg,.m4a,.mp3"
            :label="t('recordings.upload')"
            :hint="t('recordings.uploadHint')"
            data-testid="admin-recordings-file"
          />
          <q-btn
            unelevated
            no-caps
            color="primary"
            class="touch-target q-mt-sm"
            icon="mdi-upload"
            :label="t('recordings.upload')"
            :loading="uploading"
            :disable="pendingFiles.length === 0"
            data-testid="admin-recordings-upload"
            @click="upload"
          />
        </div>
        <q-banner
          v-else-if="canEdit && selectedCategory && !canUploadSelected"
          class="bg-grey-3 text-black q-mb-md"
          data-testid="admin-recordings-shared-hint"
        >
          {{ t('recordings.sharedSuperadminOnly') }}
        </q-banner>

        <div v-if="canManageRecordings && isGrid" class="row items-center q-mb-sm">
          <q-checkbox
            v-model="allSelected"
            :label="t('common.selectAll')"
            style="min-height: 44px"
            data-testid="admin-recordings-select-all"
          />
        </div>

        <BulkActionsBar v-if="canManageRecordings" :count="selected.length" @delete="bulkDialog = true" />

        <q-table
          v-model:selected="selected"
          :rows="recordings"
          :columns="columns"
          row-key="id"
          :selection="canManageRecordings ? 'multiple' : 'none'"
          flat
          bordered
          wrap-cells
          hide-bottom
          :grid="isGrid"
          :loading="loading"
          :rows-per-page-options="[0]"
        >
          <template #item="props">
            <ResponsiveTableCard :title="props.row.title" :testid="`admin-recording-row-${props.row.id}`">
              <template v-if="canManageRecordings" #select>
                <q-checkbox
                  :model-value="isSelected(props.row)"
                  :aria-label="t('recordings.selectRecording', { title: props.row.title })"
                  style="min-width: 44px; min-height: 44px"
                  @update:model-value="(value) => toggleRow(props.row, Boolean(value))"
                />
              </template>
              <template #badge>
                <q-chip dense :color="statusColor(props.row.status)" text-color="white">
                  {{ t(`recordings.status.${props.row.status}`) }}
                </q-chip>
              </template>
              <div v-if="props.row.error" class="text-caption text-negative">{{ props.row.error }}</div>
              <template v-if="canManageRecordings" #actions>
                <q-btn
                  flat
                  round
                  class="touch-target"
                  icon="mdi-chevron-up"
                  :disable="sortBusy || props.rowIndex === 0"
                  :aria-label="t('recordings.moveUp')"
                  :data-testid="`admin-recording-move-up-${props.row.id}`"
                  @click="moveRecording(props.rowIndex, -1)"
                />
                <q-btn
                  flat
                  round
                  class="touch-target"
                  icon="mdi-chevron-down"
                  :disable="sortBusy || props.rowIndex === recordings.length - 1"
                  :aria-label="t('recordings.moveDown')"
                  :data-testid="`admin-recording-move-down-${props.row.id}`"
                  @click="moveRecording(props.rowIndex, 1)"
                />
                <q-btn
                  flat
                  round
                  class="touch-target"
                  icon="mdi-pencil-outline"
                  :aria-label="t('recordings.editRecording')"
                  :data-testid="`admin-recording-edit-${props.row.id}`"
                  @click="openEdit(props.row)"
                />
                <q-btn
                  v-if="props.row.status === 'failed'"
                  flat
                  round
                  color="warning"
                  class="touch-target"
                  icon="mdi-refresh"
                  :aria-label="t('recordings.retry')"
                  :data-testid="`admin-recording-retry-${props.row.id}`"
                  @click="retry(props.row)"
                />
                <q-btn
                  flat
                  round
                  color="negative"
                  class="touch-target"
                  icon="mdi-delete-outline"
                  :aria-label="t('recordings.deleteRecording')"
                  :data-testid="`admin-recording-delete-${props.row.id}`"
                  @click="askDeleteOne(props.row)"
                />
              </template>
            </ResponsiveTableCard>
          </template>
          <template #no-data>
            <div class="full-width text-center text-grey-7 q-pa-md">{{ t('recordings.empty') }}</div>
          </template>
          <template #body-cell-title="props">
            <q-td :props="props">
              <span :data-testid="`admin-recording-row-${props.row.id}`">{{ props.row.title }}</span>
              <div v-if="props.row.error" class="text-caption text-negative recording-error">
                {{ props.row.error }}
              </div>
            </q-td>
          </template>
          <template #body-cell-status="props">
            <q-td :props="props">
              <q-chip dense :color="statusColor(props.row.status)" text-color="white">
                {{ t(`recordings.status.${props.row.status}`) }}
              </q-chip>
            </q-td>
          </template>
          <template #body-cell-actions="props">
            <q-td :props="props" class="text-right">
              <template v-if="canManageRecordings">
                <q-btn
                  flat
                  no-caps
                  class="touch-target"
                  icon="mdi-chevron-up"
                  :label="t('recordings.moveUp')"
                  :disable="sortBusy || props.rowIndex === 0"
                  :aria-label="t('recordings.moveUp')"
                  :data-testid="`admin-recording-move-up-${props.row.id}`"
                  @click="moveRecording(props.rowIndex, -1)"
                />
                <q-btn
                  flat
                  no-caps
                  class="touch-target"
                  icon="mdi-chevron-down"
                  :label="t('recordings.moveDown')"
                  :disable="sortBusy || props.rowIndex === recordings.length - 1"
                  :aria-label="t('recordings.moveDown')"
                  :data-testid="`admin-recording-move-down-${props.row.id}`"
                  @click="moveRecording(props.rowIndex, 1)"
                />
                <q-btn
                  flat
                  no-caps
                  class="touch-target"
                  icon="mdi-pencil-outline"
                  :label="t('recordings.editRecording')"
                  :aria-label="t('recordings.editRecording')"
                  :data-testid="`admin-recording-edit-${props.row.id}`"
                  @click="openEdit(props.row)"
                />
                <q-btn
                  v-if="props.row.status === 'failed'"
                  flat
                  no-caps
                  color="warning"
                  class="touch-target"
                  icon="mdi-refresh"
                  :label="t('recordings.retry')"
                  :aria-label="t('recordings.retry')"
                  :data-testid="`admin-recording-retry-${props.row.id}`"
                  @click="retry(props.row)"
                />
                <q-btn
                  flat
                  no-caps
                  color="negative"
                  class="touch-target"
                  icon="mdi-delete-outline"
                  :label="t('recordings.deleteRecording')"
                  :aria-label="t('recordings.deleteRecording')"
                  :data-testid="`admin-recording-delete-${props.row.id}`"
                  @click="askDeleteOne(props.row)"
                />
              </template>
            </q-td>
          </template>
        </q-table>
      </section>
    </div>

    <div class="lt-md q-py-xl" aria-hidden="true" />

    <q-dialog v-model="categoryDialog">
      <q-card style="min-width: 320px">
        <q-card-section>
          <div class="text-h6">
            {{ categoryEditing ? t('recordings.renameCategory') : t('recordings.addCategory') }}
          </div>
        </q-card-section>
        <q-card-section class="q-gutter-md">
          <q-input
            v-model="categoryName"
            filled
            :label="t('recordings.categoryName')"
            data-testid="admin-recording-category-name"
          />
          <q-checkbox
            v-if="!categoryEditing && isSuperadmin"
            v-model="categoryShared"
            :label="t('recordings.categoryShared')"
            data-testid="admin-recording-category-shared"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn v-close-popup flat no-caps class="touch-target" :label="t('common.cancel')" />
          <q-btn
            unelevated
            no-caps
            color="primary"
            class="touch-target"
            :label="t('common.save')"
            data-testid="admin-recording-category-save"
            @click="saveCategory"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="editDialog">
      <q-card style="min-width: 320px">
        <q-card-section>
          <div class="text-h6">{{ t('recordings.editRecording') }}</div>
        </q-card-section>
        <q-card-section class="q-gutter-md">
          <q-input
            v-model="editTitle"
            filled
            :label="t('recordings.recordingTitle')"
            data-testid="admin-recording-edit-title"
          />
          <q-input
            v-model="editDescription"
            filled
            type="textarea"
            autogrow
            :label="t('recordings.recordingDescription')"
            data-testid="admin-recording-edit-description"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn v-close-popup flat no-caps class="touch-target" :label="t('common.cancel')" />
          <q-btn
            unelevated
            no-caps
            color="primary"
            class="touch-target"
            :label="t('common.save')"
            data-testid="admin-recording-edit-save"
            @click="saveEdit"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog
      :model-value="categoryDeleteTarget !== null"
      @update:model-value="
        (open: boolean) => {
          if (!open) categoryDeleteTarget = null
        }
      "
    >
      <q-card style="min-width: 320px">
        <q-card-section>{{
          t('recordings.deleteCategoryConfirm', { name: categoryDeleteTarget?.name ?? '' })
        }}</q-card-section>
        <q-card-actions align="right">
          <q-btn v-close-popup flat no-caps class="touch-target" :label="t('common.cancel')" />
          <q-btn
            unelevated
            no-caps
            color="negative"
            class="touch-target"
            :label="t('recordings.deleteCategory')"
            data-testid="admin-recording-category-delete-confirm"
            @click="confirmDeleteCategory"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="bulkDialog" @hide="deleteTarget = null">
      <q-card style="min-width: 320px">
        <q-card-section class="text-h6">{{ deleteTitle }}</q-card-section>
        <q-card-section>{{ deleteMessage }}</q-card-section>
        <q-card-actions align="right">
          <q-btn v-close-popup flat no-caps class="touch-target" :label="t('common.cancel')" />
          <q-btn
            unelevated
            no-caps
            color="negative"
            class="touch-target"
            :label="deleteTarget ? t('recordings.deleteRecording') : t('bulk.delete')"
            :loading="bulkBusy"
            data-testid="admin-recordings-bulk-confirm"
            @click="deleteSelected"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.touch-target {
  min-width: 44px;
  min-height: 44px;
}

.recording-error {
  white-space: normal;
  overflow-wrap: anywhere;
}

.category-select {
  justify-content: flex-start;
  text-align: left;
}

.category-select :deep(.q-btn__content) {
  justify-content: flex-start;
  text-align: left;
}
</style>
