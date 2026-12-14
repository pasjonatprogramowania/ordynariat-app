<script setup lang="ts">
/**
 * Dokumenty aktywnej pielgrzymki - CRUD dokumentów wielokrotnego użytku.
 * Tworzenie i edycja w `DocumentFormDialog` (ADR-0028: zapis do wielu pielgrzymek).
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import type { PilgrimageDocument } from '@ordynariat/shared'
import { pilgrimageDocumentFormSchema } from '@ordynariat/shared'
import { COLLECTIONS, apiBaseForPage } from '@ordynariat/shared'
import { buildFileUrl } from '@ordynariat/api-client'
import PilgrimDocumentsPreview from '@ordynariat/ui/PilgrimDocumentsPreview.vue'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminClient, adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'
import { useProgressiveList } from '@/composables/useProgressiveList'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import DocumentFormDialog from '@/components/content/DocumentFormDialog.vue'
import ImportDialog from '@/components/ImportDialog.vue'
import { downloadCsv, toCsv } from '@/utils/csv'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import AdminMobileSort from '@/components/AdminMobileSort.vue'
import MoveDialog from '@/components/MoveDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'

const { t } = useI18n()
const route = useRoute()
const context = useAdminContextStore()
const session = useAdminSessionStore()
const viewMode = useAdminViewModeStore()
const isPreview = computed(() => viewMode.isPreview)
/** Opiekun (ADR-0042) + podgląd pielgrzyma: read-only - akcje zapisu ukryte. */
const canEdit = computed(() => session.canEdit && !isPreview.value)
const canCreate = computed(() => session.isStaff && !isPreview.value)

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const { rowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const pagination = ref({
  page: 1,
  rowsPerPage: rowsPerPage.value,
  rowsNumber: 0,
  sortBy: 'name',
  descending: false,
})

const items = ref<PilgrimageDocument[]>([])
const { visibleItems, setSentinel, hasMore, reset: resetProgressive } = useProgressiveList(items)
/** Podgląd pielgrzyma: tylko treści opublikowane. */
const publishedDocuments = computed(() => items.value.filter((doc) => doc.isPublished))
const total = ref(0)
const selected = ref<PilgrimageDocument[]>([])
/** „Zaznacz wszystkie" — tylko załadowane wiersze (jak w Uczestnikach). */
const allSelected = computed({
  get: () => items.value.length > 0 && selected.value.length === items.value.length,
  set: (value: boolean) => {
    selected.value = value ? [...items.value] : []
  },
})
const loading = ref(false)
const error = ref('')
const formOpen = ref(false)
const editTarget = ref<PilgrimageDocument | null>(null)
const deleteOpen = ref(false)
const deleteTarget = ref<PilgrimageDocument | null>(null)
const busy = ref(false)
/** Akcje zbiorcze: każdy start spod QDialoga z liczbą; pętle bez expectedUpdatedAt. */
const bulkDeleteOpen = ref(false)
const bulkPublishOpen = ref(false)
const moveOpen = ref(false)
const bulkBusy = ref(false)
const moveTitle = computed(
  () => `${t('bulk.moveTitle')} — ${t('bulk.selected', { count: selected.value.length })}`,
)

const fileToken = ref('')

/** Plik ze storage (ADR-0038) ma pierwszeństwo przed linkiem zewnętrznym. */
const docHref = (doc: PilgrimageDocument): string | undefined => {
  const base = apiBaseForPage(import.meta.env.VITE_PB_URL ?? '', globalThis.location?.origin ?? '')
  if (doc.file && base)
    return buildFileUrl(base, COLLECTIONS.pilgrimageDocuments, doc.id, doc.file, fileToken.value)
  return doc.fileUrl
}

/** Etykieta łącza: nazwa pliku ze storage albo pełny URL zewnętrzny. */
const docLabel = (doc: PilgrimageDocument): string => doc.file ?? doc.fileUrl ?? ''

const columns = computed(() => [
  { name: 'name', label: t('documents.name'), field: 'name', align: 'left' as const, sortable: true },
  { name: 'description', label: t('documents.description'), field: 'description', align: 'left' as const },
  { name: 'file', label: t('documents.fileUrl'), field: 'fileUrl', align: 'left' as const },
  { name: 'published', label: t('documents.published'), field: 'isPublished', align: 'left' as const },
  { name: 'actions', label: t('common.actions'), field: 'id', align: 'right' as const },
])

/** Sortowanie trafia do serwera, nie do q-table (PR-05). */
const sortParam = (): string | undefined =>
  pagination.value.sortBy ? `${pagination.value.descending ? '-' : ''}${pagination.value.sortBy}` : undefined

const fetchList = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  // Przeładowanie/filtr resetuje zaznaczenie (select-all = załadowane wiersze).
  selected.value = []
  resetProgressive()
  try {
    const tokenPromise =
      typeof adminClient.ensureFileToken === 'function'
        ? adminClient.ensureFileToken().catch(() => '')
        : Promise.resolve('')
    const load = () =>
      adminRepos.documents.listPage(pilgrimageId.value, {
        page: pagination.value.page,
        perPage: pagination.value.rowsPerPage,
        ...(sortParam() ? { sort: sortParam() } : {}),
      })
    let [result, nextFileToken] = await Promise.all([load(), tokenPromise])
    fileToken.value = nextFileToken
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
    total.value = result.data.totalItems ?? result.data.items.length
    pagination.value.page = result.data.page ?? pagination.value.page
    pagination.value.rowsNumber = result.data.totalItems ?? result.data.items.length
  } finally {
    loading.value = false
  }
}

const onRequest = (props: {
  pagination: { page: number; rowsPerPage: number; sortBy: string; descending: boolean }
}): void => {
  pagination.value = { ...pagination.value, ...props.pagination }
  void fetchList()
}

const openCreate = (): void => {
  editTarget.value = null
  formOpen.value = true
}

const openEdit = (row: PilgrimageDocument): void => {
  editTarget.value = row
  formOpen.value = true
}

const askDelete = (row: PilgrimageDocument): void => {
  deleteTarget.value = row
  deleteOpen.value = true
}

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target) return
  busy.value = true
  try {
    const result = await adminRepos.documents.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    items.value = items.value.filter((doc) => doc.id !== target.id)
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('documents.removed') })
  } finally {
    busy.value = false
  }
}

const activeName = computed(() => context.available.find((p) => p.id === pilgrimageId.value)?.name ?? '')

/** Zbiorcze usuwanie: QDialog z liczbą, pętla, błędy cząstkowe → Notify + reload + clear. */
const askBulkDelete = (): void => {
  bulkDeleteOpen.value = true
}

const confirmBulkDelete = async (): Promise<void> => {
  const targets = [...selected.value]
  if (targets.length === 0) return
  bulkBusy.value = true
  try {
    let failed = 0
    for (const target of targets) {
      const result = await adminRepos.documents.remove(target.id)
      if (!result.ok) failed += 1
    }
    bulkDeleteOpen.value = false
    if (failed > 0) Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    else Notify.create({ type: 'positive', message: t('bulk.deletedOk', { count: targets.length }) })
    await fetchList()
  } finally {
    bulkBusy.value = false
  }
}

/** Przenoszenie: MoveDialog (tytuł z liczbą) jest potwierdzeniem, pętla update bez wersji. */
const onMoveSave = async (targetPilgrimageId: string): Promise<void> => {
  const targets = [...selected.value]
  if (targets.length === 0 || !targetPilgrimageId) return
  bulkBusy.value = true
  try {
    let failed = 0
    for (const target of targets) {
      const result = await adminRepos.documents.update(target.id, { pilgrimage: targetPilgrimageId })
      if (!result.ok) failed += 1
    }
    if (failed > 0) Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    else Notify.create({ type: 'positive', message: t('bulk.savedOk', { count: targets.length }) })
    await fetchList()
  } finally {
    bulkBusy.value = false
  }
}

/** Zbiorcza publikacja: QDialog z liczbą, pętla update { isPublished: true }. */
const askBulkPublish = (): void => {
  bulkPublishOpen.value = true
}

const confirmBulkPublish = async (): Promise<void> => {
  const targets = [...selected.value]
  if (targets.length === 0) return
  bulkBusy.value = true
  try {
    let failed = 0
    for (const target of targets) {
      const result = await adminRepos.documents.update(target.id, { isPublished: true })
      if (!result.ok) failed += 1
    }
    bulkPublishOpen.value = false
    if (failed > 0) Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    else Notify.create({ type: 'positive', message: t('bulk.savedOk', { count: targets.length }) })
    await fetchList()
  } finally {
    bulkBusy.value = false
  }
}

/* ------------------------- import CSV ------------------------- */

/** Kolumny importu = pola formularza dokumentu (plik tylko jako link - bez uploadu). */
const importOpen = ref(false)

const importColumns = computed(() => [
  { key: 'name', label: t('documents.name'), required: true, format: 'tekst' },
  { key: 'description', label: t('documents.description'), required: false, format: 'tekst' },
  { key: 'fileUrl', label: t('documents.fileUrl'), required: false, format: 'link http(s)://… albo /…' },
])

const importExampleRow = ['Regulamin', 'Zasady uczestnictwa', 'https://example.com/regulamin.pdf']

const buildDocumentPayload = (row: Record<string, string>) => ({
  pilgrimage: pilgrimageId.value,
  name: (row.name ?? '').trim(),
  description: (row.description ?? '').trim() || undefined,
  fileUrl: (row.fileUrl ?? '').trim() || undefined,
  isPublished: false,
})

const validateImportRow = (row: Record<string, string>): string | null => {
  const result = pilgrimageDocumentFormSchema.safeParse(buildDocumentPayload(row))
  if (result.success) return null
  return result.error.issues[0]?.message ?? t('common.error')
}

const importImportRow = async (row: Record<string, string>): Promise<{ ok: boolean; error?: string }> => {
  const result = await adminRepos.documents.create(buildDocumentPayload(row))
  if (result.ok) return { ok: true }
  return { ok: false, error: result.error.message }
}

const onImported = async (): Promise<void> => {
  await fetchList()
}

/* ------------------------- eksport CSV ------------------------- */

/** Eksport w formacie importu (`;`, BOM, CRLF) - odwrotność importRow. */
const exportDocuments = async (): Promise<void> => {
  const result = await adminRepos.documents.listPage(pilgrimageId.value, { page: 1, perPage: 500 })
  if (!result.ok) {
    Notify.create({ type: 'negative', message: result.error.message })
    return
  }
  const csv = toCsv(
    result.data.items.map((doc) => ({
      name: doc.name,
      description: doc.description ?? '',
      fileUrl: doc.fileUrl ?? doc.file ?? '',
    })),
    importColumns.value.map((column) => ({ key: column.key, label: column.label })),
  )
  const saved = await downloadCsv(`dokumenty-${pilgrimageId.value}.csv`, csv)
  if (!saved) {
    Notify.create({ type: 'warning', message: t('consents.exportUnavailable') })
    return
  }
  Notify.create({
    type: 'positive',
    message: t('participants.exported', { count: result.data.items.length }),
  })
}

watch(pilgrimageId, () => resetProgressive())

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  await fetchList()
})

useRefreshOnResume(() => {
  if (!formOpen.value) return fetchList()
})
</script>

<template>
  <div class="q-layout-padding">
    <p class="text-body2 text-grey-7 q-mb-md">{{ t('context.label') }}: {{ activeName }}</p>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md" role="alert">
      {{ error }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="fetchList" />
      </template>
    </q-banner>

    <template v-if="!isPreview">
      <div v-if="isGrid" class="row items-center justify-between q-gutter-sm q-mb-sm">
        <q-checkbox
          v-model="allSelected"
          :label="t('common.selectAll')"
          data-testid="admin-documents-select-all"
          style="min-width: 44px; min-height: 44px"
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
        :assign-label="t('bulk.assign')"
        show-publish
        :publish-label="t('bulk.publish')"
        @delete="askBulkDelete"
        @assign="moveOpen = true"
        @publish="askBulkPublish"
      />

      <div class="utd-admin-bar">
        <q-btn
          v-if="canCreate"
          color="primary"
          no-caps
          icon="mdi-plus"
          :label="t('documents.create')"
          class="utd-admin-bar__button"
          data-testid="admin-documents-create"
          @click="openCreate"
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
            data-testid="admin-documents-import-open"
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
            data-testid="admin-documents-export"
            style="min-height: 44px"
            @click="exportDocuments"
          />
        </div>
      </div>

      <q-table
        v-model:pagination="pagination"
        v-model:selected="selected"
        separator="horizontal"
        :rows="visibleItems"
        :columns="columns"
        row-key="id"
        selection="multiple"
        :grid="isGrid"
        :rows-per-page-options="rowsPerPageOptions"
        :rows-number="total"
        :loading="loading"
        binary-state-sort
        data-testid="admin-documents-list"
        :no-data-label="t('documents.empty')"
        @request="onRequest"
      >
        <template #body-cell-file="props">
          <q-td :props="props">
            <a v-if="docHref(props.row)" :href="docHref(props.row)" target="_blank" rel="noopener">
              {{ docLabel(props.row) }}
            </a>
            <span v-else>—</span>
          </q-td>
        </template>
        <template #body-cell-published="props">
          <q-td :props="props">
            <div class="row items-center no-wrap q-gutter-x-xs">
              <q-icon
                :name="props.row.isPublished ? 'mdi-check' : 'mdi-minus'"
                :color="props.row.isPublished ? 'positive' : 'grey'"
              />
              <span>{{ props.row.isPublished ? t('common.yes') : t('common.no') }}</span>
            </div>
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
              style="min-height: 44px"
              @click="openEdit(props.row)"
            />
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              icon="mdi-delete"
              color="negative"
              :label="t('common.delete')"
              style="min-height: 44px"
              @click="askDelete(props.row)"
            />
          </q-td>
        </template>
        <template #item="props">
          <ResponsiveTableCard :title="props.row.name">
            <template #select>
              <q-checkbox v-model="props.selected" dense style="min-width: 44px; min-height: 44px" />
            </template>
            <div class="rtc-field">
              <span class="rtc-label">{{ t('documents.description') }}</span>
              <span class="rtc-value">{{ props.row.description || '—' }}</span>
            </div>
            <div class="rtc-field">
              <span class="rtc-label">{{ t('documents.fileUrl') }}</span>
              <span class="rtc-value">
                <a v-if="docHref(props.row)" :href="docHref(props.row)" target="_blank" rel="noopener">
                  {{ docLabel(props.row) }}
                </a>
                <span v-else>—</span>
              </span>
            </div>
            <div class="rtc-field">
              <span class="rtc-label">{{ t('documents.published') }}</span>
              <span class="rtc-value row items-center no-wrap q-gutter-x-xs">
                <q-icon
                  :name="props.row.isPublished ? 'mdi-check' : 'mdi-minus'"
                  :color="props.row.isPublished ? 'positive' : 'grey'"
                />
                <span>{{ props.row.isPublished ? t('common.yes') : t('common.no') }}</span>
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

      <MoveDialog v-if="canEdit" v-model="moveOpen" :title="moveTitle" @save="onMoveSave" />

      <q-dialog v-model="bulkDeleteOpen" persistent data-testid="admin-documents-bulk-delete">
        <q-card style="min-width: 360px; max-width: 480px">
          <q-card-section>
            <div class="text-h6">{{ t('bulk.deleteTitle') }}</div>
          </q-card-section>
          <q-card-section>
            {{ t('bulk.deleteConfirm', { count: selected.length }) }}
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="bulkDeleteOpen = false" />
            <q-btn
              color="negative"
              no-caps
              :label="t('common.delete')"
              :loading="bulkBusy"
              data-testid="admin-documents-bulk-delete-confirm"
              @click="confirmBulkDelete"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <q-dialog v-model="bulkPublishOpen" persistent data-testid="admin-documents-bulk-publish">
        <q-card style="min-width: 360px; max-width: 480px">
          <q-card-section>
            <div class="text-h6">{{ t('bulk.publish') }}</div>
          </q-card-section>
          <q-card-section>
            {{ t('bulk.selected', { count: selected.length }) }}
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="bulkPublishOpen = false" />
            <q-btn
              color="primary"
              no-caps
              :label="t('bulk.publish')"
              :loading="bulkBusy"
              data-testid="admin-documents-bulk-publish-confirm"
              @click="confirmBulkPublish"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <div class="lt-md q-py-xl" aria-hidden="true" />

      <DocumentFormDialog
        v-if="canCreate || canEdit"
        v-model="formOpen"
        :pilgrimage-id="pilgrimageId"
        :document="editTarget"
        @saved="fetchList"
      />

      <ImportDialog
        v-if="canEdit"
        v-model="importOpen"
        :title="t('documents.title')"
        template-filename="dokumenty-wzor.csv"
        :columns="importColumns"
        :example-row="importExampleRow"
        :validate-row="validateImportRow"
        :import-row="importImportRow"
        @imported="onImported"
      />

      <q-dialog v-model="deleteOpen" persistent data-testid="admin-documents-delete">
        <q-card style="min-width: 360px; max-width: 480px">
          <q-card-section>
            <div class="text-h6">{{ t('documents.deleteTitle') }}</div>
          </q-card-section>
          <q-card-section>
            {{ t('documents.deleteConfirm') }}
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
            <q-btn
              color="negative"
              no-caps
              :label="t('common.delete')"
              :loading="busy"
              @click="confirmDelete"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>
    </template>

    <template v-else>
      <PilgrimDocumentsPreview
        :documents="publishedDocuments"
        :resolve-doc-url="docHref"
        :loading="loading"
        :empty-title="t('documents.empty')"
      />
    </template>
  </div>
</template>
