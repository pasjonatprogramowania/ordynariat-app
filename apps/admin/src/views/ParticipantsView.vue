<script setup lang="ts">
/**
 * Tabela uczestników aktywnej pielgrzymki - paginacja, sortowanie i filtry
 * po stronie serwera (E3-04). Żadnego pobierania całej kolekcji do przeglądarki.
 *
 * Edycja w dialogu (E3-05) z walidacją zod; akcje RODO: eksport JSON
 * i usuwanie rekordu. E-mail na liście jest maskowany, pełny rekord jest
 * dostępny pod osobną trasą.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { Notify } from 'quasar'
import type { Group, Participant, ParticipantStatus } from '@ordynariat/shared'
import { formatPhonePl, signupSchema } from '@ordynariat/shared'
import ParticipantEditDialog from '@/components/ParticipantEditDialog.vue'
import ParticipantCreateDialog from '@/components/participants/ParticipantCreateDialog.vue'
import AssignParticipantsDialog from '@/components/groups/AssignParticipantsDialog.vue'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import AdminMobileSort from '@/components/AdminMobileSort.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'
import { formatIsoDate as formatDate } from '@/utils/dates'
import ExportDialog from '@/components/participants/ExportDialog.vue'
import ImportDialog from '@/components/ImportDialog.vue'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useProgressiveList } from '@/composables/useProgressiveList'
import {
  PARTICIPANT_STATUSES,
  applyParticipantsTablePatch,
  buildParticipantFilter,
  maskEmail,
  pageSnapshotAfter,
  participantStatusColor,
  participantStatusKey,
  tableStateFromQuery,
  tableStateToQuery,
  toTableQuery,
} from '@/utils/participants'
import type { ParticipantsTableState } from '@/utils/participants'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const context = useAdminContextStore()
const session = useAdminSessionStore()
/** Opiekun (ADR-0042): read-only, tylko własna grupa. */
const canEdit = computed(() => session.canEdit)
const guardianGroupId = computed(() => session.user?.guardianGroup ?? null)

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const items = ref<Participant[]>([])
const { visibleItems, setSentinel, hasMore, reset: resetProgressive } = useProgressiveList(items)
const total = ref(0)
const loading = ref(false)
const error = ref('')
/** Poprzednie dane zostają na ekranie przy błędzie odświeżenia (brak pustej tabeli). */
const keptPrevious = ref(false)
const groups = ref<Group[]>([])
const selected = ref<Participant[]>([])

/** Zaznaczenie wszystkich ZAŁADOWANYCH wierszy (bez dociągania bazy). */
const allSelected = computed({
  get: () => items.value.length > 0 && selected.value.length === items.value.length,
  set: (value: boolean) => {
    selected.value = value ? [...items.value] : []
  },
})

const isSelected = (row: Participant): boolean => selected.value.some((item) => item.id === row.id)

const toggleRow = (row: Participant, value: boolean): void => {
  selected.value = value ? [...selected.value, row] : selected.value.filter((item) => item.id !== row.id)
}

// Stan początkowy z adresu (E3-04 § 7) - link do konkretnej strony i filtra działa po wklejeniu.
const initial = tableStateFromQuery(route.query)
const { rowsPerPage: responsiveRowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const pagination = ref({
  page: initial.page,
  // Link z adresu ma pierwszeństwo; bez niego telefon dostaje 10, desktop 50.
  rowsPerPage: route.query.perPage ? initial.perPage : responsiveRowsPerPage.value,
  // Stopka QTable czyta rowsNumber z v-modelu (nie z propu) - bez tego 1 strona.
  rowsNumber: 0,
  sortBy: initial.sortBy,
  descending: initial.descending,
})
const search = ref(initial.search)
const statusFilter = ref<ParticipantStatus | null>(initial.status)
const groupFilter = ref<string | null>(initial.groupId)

const syncUrl = (): void => {
  void router.replace({
    query: tableStateToQuery({
      page: pagination.value.page,
      perPage: pagination.value.rowsPerPage,
      sortBy: pagination.value.sortBy,
      descending: pagination.value.descending,
      search: search.value,
      status: statusFilter.value,
      groupId: groupFilter.value,
    }),
  })
}

const groupName = (id: string | undefined): string =>
  groups.value.find((g) => g.id === id)?.name ?? t('participants.noGroup')

const columns = computed(() => [
  {
    name: 'lastName',
    label: t('participants.lastName'),
    field: 'lastName',
    sortable: true,
    align: 'left' as const,
  },
  {
    name: 'firstName',
    label: t('participants.firstName'),
    field: 'firstName',
    sortable: true,
    align: 'left' as const,
  },
  {
    name: 'group',
    label: t('participants.group'),
    field: 'group',
    align: 'left' as const,
    headerClasses: 'gt-xs',
  },
  {
    name: 'status',
    label: t('participants.status'),
    field: 'status',
    sortable: true,
    align: 'left' as const,
  },
  {
    name: 'phone',
    label: t('participants.phone'),
    field: 'phone',
    format: (value: unknown) => formatPhonePl(String(value ?? '')),
    align: 'left' as const,
    headerClasses: 'gt-xs',
    classes: 'gt-xs',
  },
  {
    name: 'email',
    label: t('participants.email'),
    field: 'email',
    align: 'left' as const,
    headerClasses: 'gt-xs',
  },
  {
    name: 'created',
    label: t('participants.created'),
    field: 'created',
    sortable: true,
    align: 'left' as const,
    headerClasses: 'gt-xs',
  },
  { name: 'actions', label: t('participants.actions'), field: 'id', align: 'right' as const },
])

const fetchPage = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  selected.value = []
  resetProgressive()
  try {
    const load = () => {
      const query = toTableQuery({
        page: pagination.value.page,
        perPage: pagination.value.rowsPerPage,
        sortBy: pagination.value.sortBy,
        descending: pagination.value.descending,
        filter: {
          pilgrimageId: pilgrimageId.value,
          status: statusFilter.value,
          // Opiekun widzi tylko swoją grupę - filtr serwerowy (liczniki się zgadzają).
          groupId: guardianGroupId.value ?? groupFilter.value,
          search: search.value,
        },
      })
      return adminRepos.participants.listPage(pilgrimageId.value, {
        page: query.page,
        perPage: query.perPage,
        sort: query.sort,
        filter: query.filter,
      })
    }
    let result = await load()
    if (result.ok) {
      const totalPages = result.data.totalPages ?? 0
      if (pagination.value.page > totalPages && totalPages > 0) {
        pagination.value.page = totalPages
        result = await load()
      }
    }
    const snapshot = pageSnapshotAfter(
      { items: items.value, total: total.value, page: pagination.value.page },
      result,
    )
    items.value = snapshot.items
    total.value = snapshot.total
    pagination.value.page = snapshot.page
    pagination.value.rowsNumber = snapshot.total
    error.value = snapshot.error
    keptPrevious.value = snapshot.keptPrevious
    if (result.ok) syncUrl()
  } finally {
    loading.value = false
  }
}

const onRequest = (props: {
  pagination: { page: number; rowsPerPage: number; sortBy: string; descending: boolean }
}): void => {
  pagination.value = { ...pagination.value, ...props.pagination }
  syncUrl()
  void fetchPage()
}

/** Filtry resetują stronę do 1 (E3-04 § 3). */
const currentTableState = (): ParticipantsTableState => ({
  page: pagination.value.page,
  perPage: pagination.value.rowsPerPage,
  sortBy: pagination.value.sortBy,
  descending: pagination.value.descending,
  search: search.value,
  status: statusFilter.value,
  groupId: groupFilter.value,
})

watch(pilgrimageId, () => resetProgressive())

let searchTimer = 0
watch([statusFilter, groupFilter], () => {
  pagination.value.page = applyParticipantsTablePatch(currentTableState(), {
    status: statusFilter.value,
    groupId: groupFilter.value,
  }).page
  syncUrl()
  void fetchPage()
})
watch(search, () => {
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    pagination.value.page = applyParticipantsTablePatch(currentTableState(), {
      search: search.value,
    }).page
    syncUrl()
    void fetchPage()
  }, 300)
})

const clearFilters = (): void => {
  search.value = ''
  statusFilter.value = null
  groupFilter.value = null
  pagination.value.page = 1
  syncUrl()
  void fetchPage()
}

/* ------------------------- edycja w dialogu ------------------------- */

const editOpen = ref(false)
const editTarget = ref<Participant | null>(null)

const openEdit = (row: Participant): void => {
  editTarget.value = row
  editOpen.value = true
}

/** Po zapisie podmieniamy tylko wiersz - bez przeładowania całej listy. */
const onSaved = (updated: Participant): void => {
  const index = items.value.findIndex((p) => p.id === updated.id)
  if (index >= 0) items.value[index] = updated
  editTarget.value = updated
}

/** Konflikt 409: pobierz aktualną wersję bez zamykania formularza. */
const refreshEditTarget = async (): Promise<void> => {
  const target = editTarget.value
  if (!target) return
  const result = await adminRepos.participants.getById(target.id)
  if (result.ok) editTarget.value = result.data
}

/* ------------------------- zbiorcze przypisanie do grupy ------------------------- */

const assignOpen = ref(false)
const selectedIds = computed(() => selected.value.map((p) => p.id))

const afterAssign = async (): Promise<void> => {
  selected.value = []
  await fetchPage()
}

/* ------------------------- zbiorcze usuwanie ------------------------- */

const bulkOpen = ref(false)
const bulkBusy = ref(false)

const askBulkDelete = (): void => {
  bulkOpen.value = true
}

/** Pętla zbiorcza BEZ expectedUpdatedAt; błędy cząstkowe nie blokują reszty. */
const confirmBulkDelete = async (): Promise<void> => {
  const ids = selected.value.map((p) => p.id)
  if (ids.length === 0) return
  bulkBusy.value = true
  try {
    let failed = 0
    for (const id of ids) {
      const result = await adminRepos.participants.remove(id)
      if (!result.ok) failed += 1
    }
    selected.value = []
    bulkOpen.value = false
    if (failed > 0) {
      Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    } else {
      Notify.create({ type: 'positive', message: t('bulk.deletedOk', { count: ids.length }) })
    }
    await fetchPage()
  } finally {
    bulkBusy.value = false
  }
}

/* ------------------------- ręczne dodawanie ------------------------- */

const createOpen = ref(false)

const onCreated = async (): Promise<void> => {
  await fetchPage()
}

/* ------------------------- RODO: eksport CSV, usuwanie ------------------------- */

const exportOpen = ref(false)
const exportFilter = computed(() =>
  buildParticipantFilter({
    pilgrimageId: pilgrimageId.value,
    status: statusFilter.value,
    groupId: guardianGroupId.value ?? groupFilter.value,
    search: search.value,
  }),
)
const pilgrimageSlug = computed(() => context.active?.slug ?? pilgrimageId.value)

const afterExport = (): void => {
  Notify.create({ type: 'positive', message: t('participants.exported', { count: total.value }) })
}

/* ------------------------- import CSV ------------------------- */

/** Kolumny importu = pola formularza zapisu (etykiety z kluczy participants.*). */
const importOpen = ref(false)

const importColumns = computed(() => [
  { key: 'firstName', label: t('participants.firstName'), required: true, format: 'tekst' },
  { key: 'lastName', label: t('participants.lastName'), required: true, format: 'tekst' },
  { key: 'email', label: t('participants.email'), required: true, format: 'e-mail' },
  { key: 'phone', label: t('participants.phone'), required: true, format: 'telefon (9 cyfr)' },
  { key: 'militaryUnit', label: t('participants.militaryUnit'), required: true, format: 'tekst' },
  { key: 'rank', label: t('participants.rank'), required: true, format: 'tekst' },
  { key: 'position', label: t('participants.position'), required: true, format: 'tekst' },
  { key: 'group', label: t('participants.group'), required: false, format: 'nazwa grupy (opcjonalnie)' },
])

const importExampleRow = [
  'Jan',
  'Kowalski',
  'jan.kowalski@example.com',
  '+48 000 000 000',
  '1 Brygada Pancerna',
  'kapral',
  'dowódca drużyny',
  '',
]

/** Grupa po nazwie (bez wielkości liter); pusta nazwa = bez grupy. */
const groupByName = (name: string): Group | undefined => {
  const wanted = name.trim().toLowerCase()
  return wanted ? groups.value.find((g) => g.name.trim().toLowerCase() === wanted) : undefined
}

/** Status `pending` nadaje hook serwera - formularz go nie wysyła. */
const buildParticipantPayload = (row: Record<string, string>) => ({
  pilgrimageId: pilgrimageId.value,
  groupId: groupByName(row.group ?? '')?.id,
  firstName: (row.firstName ?? '').trim(),
  lastName: (row.lastName ?? '').trim(),
  email: (row.email ?? '').trim(),
  phone: (row.phone ?? '').trim(),
  militaryUnit: (row.militaryUnit ?? '').trim(),
  rank: (row.rank ?? '').trim(),
  position: (row.position ?? '').trim(),
  consentProcessing: true as const,
  consentImage: true as const,
})

const validateImportRow = (row: Record<string, string>): string | null => {
  const groupName = (row.group ?? '').trim()
  if (groupName && !groupByName(groupName)) {
    return t('participants.importUnknownGroup', { name: groupName })
  }
  const result = signupSchema.safeParse(buildParticipantPayload(row))
  if (result.success) return null
  return result.error.issues[0]?.message ?? t('common.error')
}

const importImportRow = async (row: Record<string, string>): Promise<{ ok: boolean; error?: string }> => {
  const result = await adminRepos.participants.create(buildParticipantPayload(row))
  if (result.ok) return { ok: true }
  return { ok: false, error: result.error.message }
}

const onImported = async (): Promise<void> => {
  await fetchPage()
}

const deleteOpen = ref(false)
const deleteTarget = ref<Participant | null>(null)
const deleteBusy = ref(false)

const askDelete = (row: Participant): void => {
  deleteTarget.value = row
  deleteOpen.value = true
}

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target) return
  deleteBusy.value = true
  try {
    const result = await adminRepos.participants.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    items.value = items.value.filter((p) => p.id !== target.id)
    total.value = Math.max(0, total.value - 1)
    selected.value = selected.value.filter((p) => p.id !== target.id)
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('participants.deleted') })
  } finally {
    deleteBusy.value = false
  }
}

const activeName = computed(() => context.available.find((p) => p.id === pilgrimageId.value)?.name ?? '')

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  const groupResult = await adminRepos.groups.list(pilgrimageId.value)
  if (groupResult.ok) groups.value = groupResult.data
  // Opiekun: filtr grupy zablokowany na własnej grupie (ADR-0042) — tylko gdy
  // grupa należy do tej pielgrzymki, inaczej select pokazałby surowe id.
  if (guardianGroupId.value && groups.value.some((g) => g.id === guardianGroupId.value))
    groupFilter.value = guardianGroupId.value
  await fetchPage()
})

// Powrót do karty/aplikacji: odśwież kontekst, grupy i bieżącą stronę listy.
useRefreshOnResume(async () => {
  await context.load()
  const groupResult = await adminRepos.groups.list(pilgrimageId.value)
  if (groupResult.ok) groups.value = groupResult.data
  await fetchPage()
})
</script>

<template>
  <div class="q-layout-padding">
    <p class="text-body2 text-grey-7 q-mb-md" data-testid="admin-context-name">
      {{ t('context.label') }}: {{ activeName }}
    </p>

    <div class="row q-col-gutter-sm q-mb-md">
      <div class="col-12 col-md-5">
        <q-input
          v-model="search"
          :label="t('participants.search')"
          outlined
          dense
          clearable
          data-testid="admin-participants-search"
        >
          <template #prepend><q-icon name="mdi-magnify" /></template>
        </q-input>
      </div>
      <div class="col-6 col-md-3">
        <q-select
          v-model="statusFilter"
          :options="PARTICIPANT_STATUSES.map((s) => ({ label: t(participantStatusKey(s)), value: s }))"
          emit-value
          map-options
          :label="t('participants.statusFilter')"
          outlined
          dense
          clearable
          data-testid="admin-participants-status-filter"
        />
      </div>
      <div class="col-6 col-md-2">
        <q-select
          v-model="groupFilter"
          :options="groups.map((g) => ({ label: g.name, value: g.id }))"
          emit-value
          map-options
          :label="t('participants.groupFilter')"
          outlined
          dense
          clearable
          :disable="Boolean(guardianGroupId)"
        />
      </div>
      <div class="col-12 col-md-2 row q-gutter-xs justify-end">
        <q-btn flat no-caps color="primary" :label="t('participants.clearFilters')" @click="clearFilters" />
      </div>
    </div>

    <div class="row items-center justify-between q-gutter-sm q-mb-md">
      <q-checkbox
        v-model="allSelected"
        :label="t('common.selectAll')"
        data-testid="admin-participants-select-all"
        style="min-height: 44px"
      />
      <AdminMobileSort
        v-if="isGrid"
        :columns="columns"
        :sort-by="pagination.sortBy"
        :descending="pagination.descending"
        @change="
          (s) =>
            onRequest({ pagination: { ...pagination, page: 1, sortBy: s.sortBy, descending: s.descending } })
        "
      />
      <BulkActionsBar
        v-if="canEdit"
        :count="selected.length"
        show-assign
        :assign-label="t('participants.assignGroup')"
        @delete="askBulkDelete"
        @assign="assignOpen = true"
      />
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }} {{ keptPrevious ? t('participants.keptPrevious') : '' }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="fetchPage" />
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

    <div class="utd-admin-bar">
      <q-btn
        v-if="canEdit"
        color="primary"
        no-caps
        icon="mdi-plus"
        :label="t('participants.create')"
        class="utd-admin-bar__button"
        data-testid="admin-participants-add"
        style="min-height: 44px"
        @click="createOpen = true"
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
          data-testid="admin-participants-import-open"
          style="min-height: 44px"
          @click="importOpen = true"
        />
        <q-btn
          color="primary"
          no-caps
          icon="mdi-download"
          :label="t('common.export')"
          class="utd-admin-bar__button"
          data-testid="admin-export-open"
          @click="exportOpen = true"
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
      wrap-cells
      :grid="isGrid"
      :rows-per-page-options="rowsPerPageOptions"
      :loading="loading"
      :rows-number="total"
      binary-state-sort
      data-testid="admin-participants-table"
      :no-data-label="t('participants.title')"
      @request="onRequest"
    >
      <template #body-cell-group="props">
        <q-td :props="props" class="gt-xs">{{ groupName(props.row.group) }}</q-td>
      </template>
      <template #body-cell-status="props">
        <q-td :props="props">
          <q-badge :color="participantStatusColor(props.row.status)">
            {{ t(participantStatusKey(props.row.status)) }}
          </q-badge>
        </q-td>
      </template>
      <template #body-cell-email="props">
        <q-td :props="props" class="gt-xs">{{ maskEmail(props.row.email) }}</q-td>
      </template>
      <template #body-cell-created="props">
        <q-td :props="props" class="gt-xs">{{ formatDate(props.row.createdAt) }}</q-td>
      </template>
      <template #body-cell-actions="props">
        <q-td :props="props" class="text-right" :data-testid="`admin-row-${props.row.id}`">
          <q-btn-dropdown
            v-if="$q.screen.lt.sm"
            flat
            round
            icon="mdi-dots-vertical"
            :aria-label="t('common.actions')"
          >
            <q-list>
              <q-item
                v-close-popup
                clickable
                :to="{ name: 'admin-participant', params: { id: props.row.id } }"
              >
                <q-item-section avatar><q-icon name="mdi-eye" /></q-item-section>
                <q-item-section>{{ t('common.open') }}</q-item-section>
              </q-item>
              <q-item v-if="canEdit" v-close-popup clickable @click="openEdit(props.row)">
                <q-item-section avatar><q-icon name="mdi-pencil" /></q-item-section>
                <q-item-section>{{ t('common.edit') }}</q-item-section>
              </q-item>
              <q-item v-if="canEdit" v-close-popup clickable @click="askDelete(props.row)">
                <q-item-section avatar><q-icon name="mdi-delete" color="negative" /></q-item-section>
                <q-item-section class="text-negative">{{ t('common.delete') }}</q-item-section>
              </q-item>
            </q-list>
          </q-btn-dropdown>
          <template v-else>
            <q-btn
              flat
              no-caps
              color="primary"
              icon="mdi-eye"
              :label="t('common.open')"
              style="min-height: 44px"
              :to="{ name: 'admin-participant', params: { id: props.row.id } }"
            />
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              color="primary"
              icon="mdi-pencil"
              :label="t('common.edit')"
              style="min-height: 44px"
              @click="openEdit(props.row)"
            />
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              color="negative"
              icon="mdi-delete"
              :label="t('common.delete')"
              style="min-height: 44px"
              @click="askDelete(props.row)"
            />
          </template>
        </q-td>
      </template>
      <template #item="props">
        <ResponsiveTableCard
          :title="`${props.row.firstName} ${props.row.lastName}`"
          :testid="`admin-row-${props.row.id}`"
        >
          <template #select>
            <q-checkbox
              :model-value="isSelected(props.row)"
              dense
              style="min-width: 44px; min-height: 44px"
              @update:model-value="(value) => toggleRow(props.row, Boolean(value))"
            />
          </template>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('participants.status') }}</span>
            <span class="rtc-value">
              <q-badge :color="participantStatusColor(props.row.status)">
                {{ t(participantStatusKey(props.row.status)) }}
              </q-badge>
            </span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('participants.group') }}</span>
            <span class="rtc-value">{{ groupName(props.row.group) }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('participants.phone') }}</span>
            <span class="rtc-value">{{ formatPhonePl(props.row.phone) || '—' }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('participants.email') }}</span>
            <span class="rtc-value">{{ maskEmail(props.row.email) }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('participants.created') }}</span>
            <span class="rtc-value">{{ formatDate(props.row.createdAt) }}</span>
          </div>
          <template #actions>
            <q-btn
              flat
              no-caps
              color="primary"
              icon="mdi-eye"
              :label="t('common.open')"
              :to="{ name: 'admin-participant', params: { id: props.row.id } }"
            />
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
      <template #no-data>
        <div class="full-width text-center q-pa-md" data-testid="admin-participants-empty">
          {{ t('common.empty') }}
          <q-btn flat no-caps color="primary" :label="t('participants.clearFilters')" @click="clearFilters" />
        </div>
      </template>
    </q-table>
    <div v-if="hasMore" :ref="setSentinel" aria-hidden="true" class="q-mt-sm">
      <q-skeleton type="rect" height="56px" />
    </div>
    <div class="lt-md q-py-xl" aria-hidden="true" />

    <ParticipantCreateDialog
      v-if="canEdit"
      v-model="createOpen"
      :pilgrimage-id="pilgrimageId"
      :groups="groups"
      @created="onCreated"
    />

    <ParticipantEditDialog
      v-if="editTarget && canEdit"
      v-model="editOpen"
      :participant="editTarget"
      :groups="groups"
      @saved="onSaved"
      @refresh="refreshEditTarget"
    />

    <AssignParticipantsDialog
      v-if="canEdit"
      v-model="assignOpen"
      :pilgrimage-id="pilgrimageId"
      :participant-ids="selectedIds"
      :groups="groups"
      @saved="afterAssign"
    />

    <ExportDialog
      v-model="exportOpen"
      :pilgrimage-id="pilgrimageId"
      :pilgrimage-slug="pilgrimageSlug"
      :selected-ids="selectedIds"
      :filter="exportFilter"
      :total="total"
      @exported="afterExport"
    />

    <ImportDialog
      v-if="canEdit"
      v-model="importOpen"
      :title="t('participants.title')"
      template-filename="uczestnicy-wzor.csv"
      :columns="importColumns"
      :example-row="importExampleRow"
      :validate-row="validateImportRow"
      :import-row="importImportRow"
      @imported="onImported"
    />

    <q-dialog v-model="deleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('participants.deleteTitle') }}</div>
        </q-card-section>
        <q-card-section>
          {{
            t('participants.deleteConfirm', { name: `${deleteTarget?.firstName} ${deleteTarget?.lastName}` })
          }}
        </q-card-section>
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
