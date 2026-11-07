<script setup lang="ts">
/**
 * Książka kontaktów aktywnej pielgrzymki - CRUD osób wielokrotnego użytku.
 * Dane osobowe, bez cache; tworzenie i edycja w `PersonFormDialog`.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import type { Person } from '@ordynariat/shared'
import { personFormSchema } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos } from '@/stores/adminSession'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import PersonFormDialog from '@/components/content/PersonFormDialog.vue'
import ImportDialog from '@/components/ImportDialog.vue'
import { downloadCsv, toCsv } from '@/utils/csv'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'

const { t } = useI18n()
const route = useRoute()
const context = useAdminContextStore()

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const { rowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const pagination = ref({
  page: 1,
  rowsPerPage: rowsPerPage.value,
  rowsNumber: 0,
  sortBy: 'name',
  descending: false,
})

const items = ref<Person[]>([])
const total = ref(0)
const loading = ref(false)
const error = ref('')
const selected = ref<Person[]>([])

/** Zaznaczenie wszystkich ZAŁADOWANYCH wierszy (bez dociągania bazy). */
const allSelected = computed({
  get: () => items.value.length > 0 && selected.value.length === items.value.length,
  set: (value: boolean) => {
    selected.value = value ? [...items.value] : []
  },
})

const isSelected = (row: Person): boolean => selected.value.some((item) => item.id === row.id)

const toggleRow = (row: Person, value: boolean): void => {
  selected.value = value ? [...selected.value, row] : selected.value.filter((item) => item.id !== row.id)
}
const formOpen = ref(false)
const editTarget = ref<Person | null>(null)
const deleteOpen = ref(false)
const deleteTarget = ref<Person | null>(null)
const busy = ref(false)
const bulkOpen = ref(false)
const bulkBusy = ref(false)

const askBulkDelete = (): void => {
  bulkOpen.value = true
}

/** Pętla zbiorcza BEZ expectedUpdatedAt; błędy cząstkowe nie blokują reszty. */
const confirmBulkDelete = async (): Promise<void> => {
  const ids = selected.value.map((person) => person.id)
  if (ids.length === 0) return
  bulkBusy.value = true
  try {
    let failed = 0
    for (const id of ids) {
      const result = await adminRepos.people.remove(id)
      if (!result.ok) failed += 1
    }
    selected.value = []
    bulkOpen.value = false
    if (failed > 0) {
      Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    } else {
      Notify.create({ type: 'positive', message: t('bulk.deletedOk', { count: ids.length }) })
    }
    await fetchList()
  } finally {
    bulkBusy.value = false
  }
}

const columns = computed(() => [
  { name: 'name', label: t('people.name'), field: 'name', align: 'left' as const },
  { name: 'role', label: t('people.role'), field: 'role', align: 'left' as const },
  { name: 'phone', label: t('people.phone'), field: 'phone', align: 'left' as const },
  { name: 'email', label: t('people.email'), field: 'email', align: 'left' as const },
  { name: 'actions', label: t('common.actions'), field: 'id', align: 'right' as const },
])

const fetchList = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  selected.value = []
  try {
    const result = await adminRepos.people.listPage(pilgrimageId.value, {
      page: pagination.value.page,
      perPage: pagination.value.rowsPerPage,
      sort: 'sort_order,name',
    })
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    items.value = result.data.items
    total.value = result.data.totalItems
    pagination.value.rowsNumber = result.data.totalItems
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

const openEdit = (row: Person): void => {
  editTarget.value = row
  formOpen.value = true
}

const askDelete = (row: Person): void => {
  deleteTarget.value = row
  deleteOpen.value = true
}

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target) return
  busy.value = true
  try {
    const result = await adminRepos.people.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    items.value = items.value.filter((person) => person.id !== target.id)
    selected.value = selected.value.filter((person) => person.id !== target.id)
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('people.removed') })
  } finally {
    busy.value = false
  }
}

const activeName = computed(() => context.available.find((p) => p.id === pilgrimageId.value)?.name ?? '')

/* ------------------------- import CSV ------------------------- */

/** Kolumny importu = pola formularza osoby. */
const importOpen = ref(false)

const importColumns = computed(() => [
  { key: 'name', label: t('people.name'), required: true, format: 'tekst' },
  { key: 'role', label: t('people.role'), required: false, format: 'tekst' },
  { key: 'phone', label: t('people.phone'), required: false, format: 'telefon (min. 6 znaków)' },
  { key: 'email', label: t('people.email'), required: false, format: 'e-mail' },
  { key: 'notes', label: t('people.notes'), required: false, format: 'tekst' },
])

const importExampleRow = [
  'Anna Nowak',
  'Medyk',
  '+48 000 000 000',
  'anna.nowak@example.com',
  'Alergia na orzechy',
]

const buildPersonPayload = (row: Record<string, string>) => ({
  pilgrimage: pilgrimageId.value,
  name: (row.name ?? '').trim(),
  role: (row.role ?? '').trim() || undefined,
  phone: (row.phone ?? '').trim() || undefined,
  email: (row.email ?? '').trim() || undefined,
  notes: (row.notes ?? '').trim() || undefined,
})

const validateImportRow = (row: Record<string, string>): string | null => {
  const result = personFormSchema.safeParse(buildPersonPayload(row))
  if (result.success) return null
  return result.error.issues[0]?.message ?? t('common.error')
}

const importImportRow = async (row: Record<string, string>): Promise<{ ok: boolean; error?: string }> => {
  const result = await adminRepos.people.create(buildPersonPayload(row))
  if (result.ok) return { ok: true }
  return { ok: false, error: result.error.message }
}

const onImported = async (): Promise<void> => {
  await fetchList()
}

/* ------------------------- eksport CSV ------------------------- */

/** Eksport w formacie importu (`;`, BOM, CRLF) - odwrotność importRow. Zawiera dane osobowe jak eksport uczestników. */
const exportPeople = async (): Promise<void> => {
  const result = await adminRepos.people.list(pilgrimageId.value, {
    page: 1,
    perPage: 500,
    sort: 'sort_order,name',
  })
  if (!result.ok) {
    Notify.create({ type: 'negative', message: result.error.message })
    return
  }
  const csv = toCsv(
    result.data.map((person) => ({
      name: person.name,
      role: person.role ?? '',
      phone: person.phone ?? '',
      email: person.email ?? '',
      notes: person.notes ?? '',
    })),
    importColumns.value.map((column) => ({ key: column.key, label: column.label })),
  )
  const saved = await downloadCsv(`osoby-${pilgrimageId.value}.csv`, csv)
  if (!saved) {
    Notify.create({ type: 'warning', message: t('consents.exportUnavailable') })
    return
  }
  Notify.create({ type: 'positive', message: t('participants.exported', { count: result.data.length }) })
}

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
    <p class="text-caption text-grey-7 q-mb-md">{{ t('context.label') }}: {{ activeName }}</p>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md" role="alert">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchList" />
      </template>
    </q-banner>

    <div class="row items-center q-gutter-sm q-mb-md">
      <q-checkbox
        v-model="allSelected"
        :label="t('common.selectAll')"
        data-testid="admin-people-select-all"
        style="min-height: 44px"
      />
      <BulkActionsBar :count="selected.length" @delete="askBulkDelete" />
    </div>

    <q-table
      v-model:pagination="pagination"
      v-model:selected="selected"
      separator="horizontal"
      :rows="items"
      :columns="columns"
      row-key="id"
      selection="multiple"
      :grid="isGrid"
      :rows-per-page-options="rowsPerPageOptions"
      :rows-number="total"
      :loading="loading"
      data-testid="admin-people-list"
      :no-data-label="t('people.empty')"
      @request="onRequest"
    >
      <template #body-cell-actions="props">
        <q-td :props="props" class="text-right">
          <q-btn
            flat
            no-caps
            color="primary"
            icon="mdi-pencil"
            :label="t('common.edit')"
            style="min-height: 44px"
            @click="openEdit(props.row)"
          />
          <q-btn
            flat
            no-caps
            color="negative"
            icon="mdi-delete"
            :label="t('common.delete')"
            style="min-height: 44px"
            @click="askDelete(props.row)"
          />
        </q-td>
      </template>
      <template #item="props">
        <ResponsiveTableCard :title="props.row.name">
          <template #select>
            <q-checkbox
              :model-value="isSelected(props.row)"
              dense
              style="min-width: 44px; min-height: 44px"
              @update:model-value="(value) => toggleRow(props.row, Boolean(value))"
            />
          </template>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('people.role') }}</span>
            <span class="rtc-value">{{ props.row.role || '—' }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('people.phone') }}</span>
            <span class="rtc-value">{{ props.row.phone || '—' }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('people.email') }}</span>
            <span class="rtc-value">{{ props.row.email || '—' }}</span>
          </div>
          <template #actions>
            <q-btn
              flat
              no-caps
              color="primary"
              icon="mdi-pencil"
              :label="t('common.edit')"
              @click="openEdit(props.row)"
            />
            <q-btn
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

    <div class="utd-admin-bar">
      <q-btn
        outline
        color="primary"
        no-caps
        icon="mdi-upload"
        :label="t('common.import')"
        class="utd-admin-bar__button"
        data-testid="admin-people-import-open"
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
        data-testid="admin-people-export"
        style="min-height: 44px"
        @click="exportPeople"
      />
      <q-btn
        color="primary"
        no-caps
        icon="mdi-plus"
        :label="t('people.create')"
        class="utd-admin-bar__button"
        @click="openCreate"
      />
    </div>
    <div class="lt-md q-py-xl" aria-hidden="true" />

    <PersonFormDialog
      v-model="formOpen"
      :pilgrimage-id="pilgrimageId"
      :person="editTarget"
      @saved="fetchList"
    />

    <ImportDialog
      v-model="importOpen"
      :title="t('people.title')"
      template-filename="osoby-wzor.csv"
      :columns="importColumns"
      :example-row="importExampleRow"
      :validate-row="validateImportRow"
      :import-row="importImportRow"
      @imported="onImported"
    />

    <q-dialog v-model="deleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('people.deleteTitle') }}</div>
        </q-card-section>
        <q-card-section>
          {{ t('people.deleteConfirm', { name: deleteTarget?.name ?? '' }) }}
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

    <q-dialog v-model="bulkOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('bulk.deleteTitle') }}</div>
        </q-card-section>
        <q-card-section>
          {{ t('bulk.deleteConfirm', { count: selected.length }) }}
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="bulkOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :loading="bulkBusy"
            data-testid="bulk-delete-confirm"
            @click="confirmBulkDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>
