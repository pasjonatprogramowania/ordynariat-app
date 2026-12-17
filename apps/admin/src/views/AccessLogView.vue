<script setup lang="ts">
/**
 * Log dostępu (E3-12) - tabela serwerowa, tylko odczyt.
 * Widok pokazuje ZAMASKOWANE adresy (`actorEmailMasked`) - pełne e-maile
 * i adresy IP nigdy nie trafiają do logów ani na ekran (RODO, ADR-0010).
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { parseTimestamp, type AccessLog, type AccessLogAction } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import { useAdminContextStore } from '@/stores/adminContext'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import AdminMobileSort from '@/components/AdminMobileSort.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'

const { t, te } = useI18n()
const context = useAdminContextStore()

/** Akcje dostępne w filtrze - pełna lista ze słownika `AccessLogAction`. */
const ACTION_OPTIONS: readonly AccessLogAction[] = [
  'list_participants',
  'view_participant',
  'update_participant',
  'export_participants',
  'delete_data',
  'create_pilgrimage',
  'update_pilgrimage',
  'archive_pilgrimage',
  'remove_pilgrimage',
  'create_group',
  'update_group',
  'remove_group',
  'assign_group',
  'create_song',
  'update_song',
  'remove_song',
  'create_prayer',
  'update_prayer',
  'remove_prayer',
  'create_day',
  'update_day',
  'remove_day',
  'create_event',
  'update_event',
  'remove_event',
  'publish_plan',
  'create_map_point',
  'update_map_point',
  'remove_map_point',
  'grant_role',
  'revoke_role',
  'change_email',
  'export_consents',
  'create_consent',
  'request_deletion',
]

const items = ref<AccessLog[]>([])
/** Wiersze wybrane w tabeli (jak w Uczestnikach: `selection="multiple"`). Widok read-only - sam wybór, bez akcji. */
const selected = ref<AccessLog[]>([])
/** „Zaznacz wszystkie" nad listą w trybie grid - tylko załadowane wiersze. */
const allSelected = computed({
  get: () => items.value.length > 0 && selected.value.length === items.value.length,
  set: (value: boolean) => {
    selected.value = value ? [...items.value] : []
  },
})
const total = ref(0)
const loading = ref(false)
const error = ref('')

const { rowsPerPage: responsiveRowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const pagination = ref({
  page: 1,
  rowsPerPage: responsiveRowsPerPage.value,
  rowsNumber: 0,
  sortBy: 'created',
  descending: true,
})
const actionFilter = ref<AccessLogAction | null>(null)
const dateFrom = ref('')
const dateTo = ref('')

/** Escapowanie backslashu i cudzysłowu w filtrze PocketBase. */
const esc = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

/** Filtr PocketBase: pielgrzymka + akcja + zakres dat (`created >= ... && created <= ...`). */
const buildFilter = (): string => {
  const parts: string[] = []
  // Bez wybranej pielgrzymki log nie ma kontekstu do zawężenia.
  if (context.activeId) parts.push(`pilgrimage = "${esc(context.activeId)}"`)
  if (actionFilter.value) parts.push(`action = "${actionFilter.value}"`)
  if (dateFrom.value) parts.push(`created >= "${esc(dateFrom.value)} 00:00:00"`)
  if (dateTo.value) parts.push(`created <= "${esc(dateTo.value)} 23:59:59"`)
  return parts.join(' && ')
}

const actionOptions = computed(() => ACTION_OPTIONS.map((a) => ({ label: actionLabel(a), value: a })))

/** Etykieta akcji z fallbackiem do surowego kodu, gdy brak klucza. */
const actionLabel = (action: AccessLogAction): string => {
  const key = `accessLog.actions.${action}`
  return te(key) ? t(key) : action
}

const columns = computed(() => [
  {
    name: 'created',
    label: t('accessLog.occurredAt'),
    field: 'created',
    sortable: true,
    align: 'left' as const,
  },
  { name: 'actor', label: t('accessLog.actor'), field: 'actorEmailMasked', align: 'left' as const },
  { name: 'action', label: t('accessLog.action'), field: 'action', align: 'left' as const },
  { name: 'pilgrimage', label: t('accessLog.pilgrimage'), field: 'pilgrimageName', align: 'left' as const },
  { name: 'recordCount', label: t('accessLog.recordCount'), field: 'recordCount', align: 'right' as const },
  { name: 'details', label: t('accessLog.details'), field: 'details', align: 'left' as const },
])

/** Czas lokalny - pusty, gdy brak danych. */
const formatTime = (value: string | undefined): string => {
  const date = parseTimestamp(value)
  return date ? date.toLocaleString() : '—'
}

const fetchPage = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    const filter = buildFilter()
    const load = () =>
      adminRepos.accessLogs.listPage(undefined, {
        page: pagination.value.page,
        perPage: pagination.value.rowsPerPage,
        sort: `${pagination.value.descending ? '-' : ''}${pagination.value.sortBy || 'created'}`,
        ...(filter ? { filter } : {}),
      })
    let result = await load()
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    const totalPages = result.data.totalPages ?? 0
    if (pagination.value.page > totalPages && totalPages > 0) {
      pagination.value.page = totalPages
      result = await load()
      if (!result.ok) {
        error.value = result.error.message
        return
      }
    }
    items.value = result.data.items
    total.value = result.data.totalItems
    pagination.value.page = result.data.page
    pagination.value.rowsNumber = result.data.totalItems
    selected.value = []
  } finally {
    loading.value = false
  }
}

const onRequest = (props: {
  pagination: { page: number; rowsPerPage: number; sortBy: string; descending: boolean }
}): void => {
  pagination.value = { ...pagination.value, ...props.pagination }
  void fetchPage()
}

/** Filtry resetują stronę do 1. */
watch([actionFilter, dateFrom, dateTo], () => {
  pagination.value.page = 1
  void fetchPage()
})

const clearFilters = (): void => {
  actionFilter.value = null
  dateFrom.value = ''
  dateTo.value = ''
  pagination.value.page = 1
  void fetchPage()
}

onMounted(() => {
  void context.load()
  void fetchPage()
  // Wejście do logu też jest zdarzeniem - inaczej rejestr nie jest kompletny.
  void adminRepos.accessLogs.logClientEvent({
    action: 'access_log.view',
    pilgrimageId: context.activeId || undefined,
  })
})
</script>

<template>
  <div class="q-layout-padding">
    <!-- Retencja logów: 12 miesięcy (ADR-0010). -->
    <p class="text-body2 text-grey-7 q-mb-md">{{ t('accessLog.retention') }}</p>

    <div class="row q-col-gutter-sm q-mb-md">
      <div class="col-12 col-md-4">
        <q-select
          v-model="actionFilter"
          :options="actionOptions"
          emit-value
          map-options
          :label="t('accessLog.filterAction')"
          outlined
          dense
          clearable
          data-testid="admin-access-log-filter-action"
        />
      </div>
      <div class="col-6 col-md-3">
        <q-input v-model="dateFrom" :label="t('accessLog.filterFrom')" outlined dense type="date" clearable />
      </div>
      <div class="col-6 col-md-3">
        <q-input v-model="dateTo" :label="t('accessLog.filterTo')" outlined dense type="date" clearable />
      </div>
      <div class="col-12 col-md-2 row justify-end">
        <q-btn flat no-caps color="primary" :label="t('common.all')" @click="clearFilters" />
      </div>
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="fetchPage" />
      </template>
    </q-banner>

    <div v-if="isGrid" class="row items-center justify-between q-gutter-sm q-mb-sm">
      <q-checkbox
        v-model="allSelected"
        :label="t('common.selectAll')"
        data-testid="admin-access-log-select-all"
        style="min-width: 44px; min-height: 44px"
      />
      <AdminMobileSort
        :columns="columns"
        :sort-by="pagination.sortBy"
        :descending="pagination.descending"
        @change="
          (s) =>
            onRequest({ pagination: { ...pagination, page: 1, sortBy: s.sortBy, descending: s.descending } })
        "
      />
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
      :loading="loading"
      :rows-number="total"
      binary-state-sort
      data-testid="admin-access-log-table"
      :no-data-label="t('accessLog.empty')"
      @request="onRequest"
    >
      <template #body-cell-created="props">
        <q-td :props="props">{{ formatTime(props.row.created) }}</q-td>
      </template>
      <template #body-cell-actor="props">
        <q-td :props="props">{{ props.row.actorEmailMasked ?? '—' }}</q-td>
      </template>
      <template #body-cell-action="props">
        <q-td :props="props">{{ actionLabel(props.row.action) }}</q-td>
      </template>
      <template #body-cell-pilgrimage="props">
        <q-td :props="props">{{ props.row.pilgrimageName ?? '—' }}</q-td>
      </template>
      <template #body-cell-recordCount="props">
        <q-td :props="props">{{ props.row.recordCount ?? '—' }}</q-td>
      </template>
      <template #item="props">
        <ResponsiveTableCard
          :title="actionLabel(props.row.action)"
          :testid="`admin-access-log-row-${props.row.id}`"
        >
          <template #select>
            <q-checkbox v-model="props.selected" dense style="min-width: 44px; min-height: 44px" />
          </template>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('accessLog.occurredAt') }}</span>
            <span class="rtc-value">{{ formatTime(props.row.created) }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('accessLog.actor') }}</span>
            <span class="rtc-value">{{ props.row.actorEmailMasked ?? '—' }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('accessLog.pilgrimage') }}</span>
            <span class="rtc-value">{{ props.row.pilgrimageName ?? '—' }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('accessLog.recordCount') }}</span>
            <span class="rtc-value">{{ props.row.recordCount ?? '—' }}</span>
          </div>
          <div v-if="props.row.details" class="rtc-field">
            <span class="rtc-label">{{ t('accessLog.details') }}</span>
            <span class="rtc-value">{{ props.row.details }}</span>
          </div>
        </ResponsiveTableCard>
      </template>
    </q-table>
  </div>
</template>
