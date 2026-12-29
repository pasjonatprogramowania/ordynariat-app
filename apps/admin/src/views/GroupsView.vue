<script setup lang="ts">
/**
 * Lista grup aktywnej pielgrzymki (E3-07).
 * Liczba uczestników liczona po stronie klienta z jednego pobrania (perPage 500).
 * Usunięcie grupy nigdy nie usuwa uczestników - najpierw przeniesienie lub odpięcie.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import type { AdminUser, Group } from '@ordynariat/shared'
import { formatPhonePl, groupFormSchema } from '@ordynariat/shared'
import type { GroupContentUsage } from '@ordynariat/api-client'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import GroupFormDialog from '@/components/groups/GroupFormDialog.vue'
import GroupAddParticipantsDialog from '@/components/groups/GroupAddParticipantsDialog.vue'
import GroupFeaturesDialog from '@/components/groups/GroupFeaturesDialog.vue'
import ImportDialog from '@/components/ImportDialog.vue'
import { downloadCsv, toCsv } from '@/utils/csv'
import { nextGroupColor } from '@/utils/groups'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import AdminMobileSort from '@/components/AdminMobileSort.vue'
import ReorderDialog from '@/components/ReorderDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'
import type { ReorderItem } from '@ordynariat/ui/ReorderList.vue'
import { nextSortOrder, persistSortOrder, sortByOrder } from '@/utils/reorder'

const { t } = useI18n()
const route = useRoute()
const context = useAdminContextStore()
const session = useAdminSessionStore()
/** Opiekun (ADR-0042): read-only, widzi tylko własną grupę. */
const canEdit = computed(() => session.canEdit)
const guardianGroupId = computed(() => session.user?.guardianGroup ?? null)

/** Escapowanie backslashu i cudzysłowu w filtrze PocketBase. */
const esc = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const { rowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const pagination = ref({
  page: 1,
  rowsPerPage: rowsPerPage.value,
  rowsNumber: 0,
  sortBy: '',
  descending: false,
})

const groups = ref<Group[]>([])
const total = ref(0)
const memberCount = ref<Record<string, number>>({})
/** Opiekunowie (role=opiekun) z jednego pobrania - etykiety w tabeli (ADR-0044). */
const guardiansByGroup = ref<Record<string, { name: string; phone: string; email: string }>>({})
const loading = ref(false)
const error = ref('')
const selected = ref<Group[]>([])

/** Zaznaczenie wszystkich ZAŁADOWANYCH wierszy (bez dociągania bazy). */
const allSelected = computed({
  get: () => sortedGroups.value.length > 0 && selected.value.length === sortedGroups.value.length,
  set: (value: boolean) => {
    selected.value = value ? [...sortedGroups.value] : []
  },
})

const isSelected = (row: Group): boolean => selected.value.some((item) => item.id === row.id)

const toggleRow = (row: Group, value: boolean): void => {
  selected.value = value ? [...selected.value, row] : selected.value.filter((item) => item.id !== row.id)
}

const formOpen = ref(false)
const formGroup = ref<Group | null>(null)

/* ------------------------- dopisywanie członków ------------------------- */

const membersOpen = ref(false)
const membersTarget = ref<Group | null>(null)

const openMembers = (row: Group): void => {
  membersTarget.value = row
  membersOpen.value = true
}

/* ------------------------- funkcje aplikacji (ADR-0093) ------------------------- */

const featuresOpen = ref(false)
const featuresTarget = ref<Group | null>(null)

const openFeatures = (row: Group): void => {
  featuresTarget.value = row
  featuresOpen.value = true
}

const featuresLabel = (row: Group): string => {
  const count = row.disabledFeatures?.length ?? 0
  return count > 0 ? t('groupFeatures.disabledCount', { count }) : t('groupFeatures.allEnabled')
}

const deleteOpen = ref(false)
const deleteTarget = ref<Group | null>(null)
const deleteCount = ref(0)
const deleteBusy = ref(false)
const deleteMoveTo = ref<string | null>(null)

const bulkOpen = ref(false)
const bulkBusy = ref(false)
const bulkMoveTo = ref<string | null>(null)
const reorderOpen = ref(false)
const reorderLoading = ref(false)
const reorderSaving = ref(false)
const reorderRecords = ref<Group[]>([])
const reorderItems = computed<ReorderItem[]>(() =>
  reorderRecords.value.map((group) => ({ id: group.id, label: group.name })),
)

/** Cele przenosin przy kasowaniu zbiorczym: grupy spoza zaznaczenia. */
const bulkMoveOptions = computed(() =>
  groups.value
    .filter((g) => !selected.value.some((item) => item.id === g.id))
    .map((g) => ({ label: g.name, value: g.id })),
)

const columns = computed(() => [
  { name: 'name', label: t('groups.name'), field: 'name', sortable: true, align: 'left' as const },
  { name: 'leader', label: t('groups.leaderName'), field: 'leaderName', align: 'left' as const },
  { name: 'color', label: t('groups.color'), field: 'color', align: 'left' as const },
  {
    name: 'count',
    label: t('groups.participantsCount'),
    field: (row: Group) => memberCount.value[row.id] ?? 0,
    sortable: true,
    align: 'left' as const,
  },
  { name: 'features', label: t('groupFeatures.column'), field: 'id', align: 'left' as const },
  { name: 'actions', label: t('common.actions'), field: 'id', align: 'right' as const },
])

const sortedGroups = computed(() => {
  const dir = pagination.value.descending ? -1 : 1
  const sortBy = pagination.value.sortBy
  const all = [...groups.value].sort((a, b) => {
    if (sortBy === 'count') {
      const ca = memberCount.value[a.id] ?? 0
      const cb = memberCount.value[b.id] ?? 0
      if (ca !== cb) return (ca - cb) * dir
    }
    if (!sortBy) {
      const orderDiff = (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER)
      if (orderDiff !== 0) return orderDiff
    }
    return a.name.localeCompare(b.name, 'pl') * (sortBy === 'name' ? dir : 1)
  })
  // Opiekun widzi tylko swoją grupę (mało danych - filtr po stronie klienta).
  if (guardianGroupId.value) return all.filter((g) => g.id === guardianGroupId.value)
  return all
})

const onMobileSort = (s: { sortBy: string; descending: boolean }): void => {
  pagination.value = { ...pagination.value, page: 1, sortBy: s.sortBy, descending: s.descending }
}

/**
 * Opiekun grupy: konto z rolą `opiekun` przypisane przez `guardian_group`
 * (ADR-0044), a gdy go brak — stary tekst z bazy (fallback legacy).
 */
const leaderLabel = (row: Group): string => {
  const guardian = guardiansByGroup.value[row.id]
  if (guardian) return `${guardian.name || guardian.email} — ${formatPhonePl(guardian.phone)}`
  return row.leaderName || '—'
}

const activeName = computed(() => context.available.find((p) => p.id === pilgrimageId.value)?.name ?? '')

const fetchAll = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  selected.value = []
  try {
    const load = () =>
      adminRepos.groups.listPage(pilgrimageId.value, {
        page: pagination.value.page,
        perPage: pagination.value.rowsPerPage,
        sort: 'sort_order,name',
      })
    let groupResult = await load()
    if (!groupResult.ok) {
      error.value = groupResult.error.message
      return
    }
    const totalPages = groupResult.data.totalPages ?? 0
    if (pagination.value.page > totalPages && totalPages > 0) {
      pagination.value.page = totalPages
      groupResult = await load()
      if (!groupResult.ok) {
        error.value = groupResult.error.message
        return
      }
    }
    groups.value = groupResult.data.items
    total.value = groupResult.data.totalItems
    pagination.value.rowsNumber = groupResult.data.totalItems
    // Jedno pobranie uczestników i zliczenie po grupie (bez N zapytań).
    const page = await adminRepos.participants.listPage(pilgrimageId.value, { perPage: 500 })
    const counts: Record<string, number> = {}
    if (page.ok) {
      for (const p of page.data.items) {
        if (p.group) counts[p.group] = (counts[p.group] ?? 0) + 1
      }
    }
    memberCount.value = counts
    // Opiekunowie (role=opiekun) — etykieta kolumny "Opiekun" (ADR-0044).
    // Zakres widoku: aktywna pielgrzymka albo brak przypisania.
    const usersPage = await adminRepos.users.listPage({
      page: 1,
      perPage: 200,
      filter: `role = "opiekun" && (assigned_pilgrimage = "${esc(pilgrimageId.value)}" || assigned_pilgrimage = "")`,
    })
    const byGroup: Record<string, { name: string; phone: string; email: string }> = {}
    if (usersPage.ok) {
      for (const user of usersPage.data.items as AdminUser[]) {
        if (user.guardianGroup) {
          byGroup[user.guardianGroup] = {
            name: user.name || '',
            phone: user.phone || '',
            email: user.email,
          }
        }
      }
    }
    guardiansByGroup.value = byGroup
  } finally {
    loading.value = false
  }
}

const onRequest = (props: {
  pagination: { page: number; rowsPerPage: number; sortBy: string; descending: boolean }
}): void => {
  pagination.value = { ...pagination.value, ...props.pagination }
  void fetchAll()
}

const openCreate = (): void => {
  formGroup.value = null
  formOpen.value = true
}
const openEdit = (row: Group): void => {
  formGroup.value = row
  formOpen.value = true
}

const openReorder = async (): Promise<void> => {
  if (!canEdit.value) return
  reorderOpen.value = true
  reorderLoading.value = true
  try {
    const result = await adminRepos.groups.listPage(pilgrimageId.value, {
      page: 1,
      perPage: 500,
      sort: 'sort_order,name',
    })
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      reorderOpen.value = false
      return
    }
    reorderRecords.value = sortByOrder(result.data.items, (a, b) => a.name.localeCompare(b.name, 'pl'))
  } finally {
    reorderLoading.value = false
  }
}

const saveReorder = async (orderedIds: string[]): Promise<void> => {
  if (!canEdit.value || reorderSaving.value) return
  const prev = reorderRecords.value
  const byId = new Map(prev.map((group) => [group.id, group]))
  const next = orderedIds.map((id) => byId.get(id)).filter((group): group is Group => Boolean(group))
  if (next.length !== prev.length) return
  reorderSaving.value = true
  try {
    const result = await persistSortOrder(prev, next, (id, sortOrder, expectedUpdatedAt) =>
      adminRepos.groups.update(id, { sortOrder }, { expectedUpdatedAt }),
    )
    if (!result.ok) {
      Notify.create({ type: 'negative', message: t('reorder.failed') })
      return
    }
    reorderOpen.value = false
    Notify.create({ type: 'positive', message: t('reorder.saved') })
    await fetchAll()
  } finally {
    reorderSaving.value = false
  }
}

const deleteOptions = computed(() =>
  groups.value.filter((g) => g.id !== deleteTarget.value?.id).map((g) => ({ label: g.name, value: g.id })),
)

/* ------------------------- treści usuwanych grup (#967) ------------------------- */

/** `null` = jeszcze nie sprawdzono; wtedy przycisk „Usuń” jest zablokowany. */
const usage = ref<GroupContentUsage | null>(null)
let usageRequest = 0

const blockedKinds = computed(() =>
  Object.entries(usage.value?.counts ?? {})
    .filter(([, count]) => count > 0)
    .map(([kind, count]) => `${t(`groups.contentKinds.${kind}`)}: ${count}`)
    .join(', '),
)

/** Zwraca `true`, gdy grupy można usunąć bez odsłonięcia ich treści. */
const checkContent = async (ids: string[]): Promise<boolean> => {
  const request = ++usageRequest
  const result = await adminRepos.groups.contentUsage(ids)
  if (request !== usageRequest) return false
  if (!result.ok) {
    usage.value = null
    Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
    return false
  }
  usage.value = result.data
  return result.data.total === 0
}

const askDelete = (row: Group): void => {
  usage.value = null
  void checkContent([row.id])
  deleteTarget.value = row
  deleteCount.value = memberCount.value[row.id] ?? 0
  deleteMoveTo.value = null
  deleteOpen.value = true
}

/**
 * Usunięcie grupy: najpierw przenosimy lub odpinamy jej uczestników,
 * dopiero potem usuwamy samą grupę. Uczestnicy nigdy nie są usuwani.
 */
const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target) return
  deleteBusy.value = true
  try {
    // Sprawdzenie przed przenosinami: odmowa serwera nie może zostawić grupy bez ludzi.
    if (!(await checkContent([target.id]))) return
    const page = await adminRepos.participants.listPage(pilgrimageId.value, {
      perPage: 500,
      filter: `pilgrimage = "${pilgrimageId.value}" && group = "${target.id}"`,
    })
    if (!page.ok) {
      Notify.create({ type: 'negative', message: page.error.message })
      return
    }
    const ids = page.data.items.map((p) => p.id)
    if (ids.length > 0) {
      const moved = await adminRepos.groups.assignParticipants(pilgrimageId.value, ids, deleteMoveTo.value)
      if (!moved.ok) {
        Notify.create({ type: 'negative', message: moved.error.message })
        return
      }
    }
    const removed = await adminRepos.groups.remove(target.id)
    if (!removed.ok) {
      Notify.create({ type: 'negative', message: removed.error.message })
      return
    }
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('groups.removed') })
    await fetchAll()
  } finally {
    deleteBusy.value = false
  }
}

const askBulkDelete = (): void => {
  bulkMoveTo.value = null
  usage.value = null
  void checkContent(selected.value.map((g) => g.id))
  bulkOpen.value = true
}

/**
 * Zbiorcze usuwanie grup: każda grupa najpierw przenosi lub odpina swoich
 * uczestników (jak przy usuwaniu pojedynczym), dopiero potem jest usuwana.
 * Uczestnicy nigdy nie są usuwani. Błędy cząstkowe nie blokują reszty.
 */
const confirmBulkDelete = async (): Promise<void> => {
  const targets = [...selected.value]
  if (targets.length === 0) return
  bulkBusy.value = true
  try {
    if (!(await checkContent(targets.map((g) => g.id)))) return
    let failed = 0
    for (const group of targets) {
      const page = await adminRepos.participants.listPage(pilgrimageId.value, {
        perPage: 500,
        filter: `pilgrimage = "${pilgrimageId.value}" && group = "${group.id}"`,
      })
      if (!page.ok) {
        failed += 1
        continue
      }
      const ids = page.data.items.map((p) => p.id)
      if (ids.length > 0) {
        const moved = await adminRepos.groups.assignParticipants(pilgrimageId.value, ids, bulkMoveTo.value)
        if (!moved.ok) {
          failed += 1
          continue
        }
      }
      const removed = await adminRepos.groups.remove(group.id)
      if (!removed.ok) failed += 1
    }
    selected.value = []
    bulkOpen.value = false
    if (failed > 0) {
      Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    } else {
      Notify.create({ type: 'positive', message: t('bulk.deletedOk', { count: targets.length }) })
    }
    await fetchAll()
  } finally {
    bulkBusy.value = false
  }
}

/* ------------------------- import CSV ------------------------- */

/** Kolumny importu = pola formularza grupy (bez koloru - nadaje go aplikacja). */
const importOpen = ref(false)
let importUsedColors: string[] = []

/** Kolejny wolny kolor palety dla nowej grupy (formularz i import). */
const nextFreeColor = computed(() => nextGroupColor(groups.value.map((g) => g.color ?? '')))

const importColumns = computed(() => [
  { key: 'name', label: t('groups.name'), required: true, format: 'tekst' },
  { key: 'leaderName', label: t('groups.leaderName'), required: false, format: 'tekst' },
  { key: 'leaderPhone', label: t('groups.leaderPhone'), required: false, format: 'telefon (min. 6 znaków)' },
  { key: 'capacity', label: t('groups.capacity'), required: false, format: 'liczba' },
])

const importExampleRow = ['Grupa 1', 'Jan Kowalski', '+48 000 000 000', '20']

const buildGroupPayload = (row: Record<string, string>) => {
  const capacityText = (row.capacity ?? '').trim()
  return {
    pilgrimage: pilgrimageId.value,
    name: (row.name ?? '').trim(),
    leaderName: (row.leaderName ?? '').trim() || undefined,
    leaderPhone: (row.leaderPhone ?? '').trim() || undefined,
    capacity: capacityText ? Number(capacityText) : undefined,
  }
}

const validateImportRow = (row: Record<string, string>): string | null => {
  const result = groupFormSchema.safeParse(buildGroupPayload(row))
  if (result.success) return null
  return result.error.issues[0]?.message ?? t('common.error')
}

const importImportRow = async (row: Record<string, string>): Promise<{ ok: boolean; error?: string }> => {
  const color = nextGroupColor([...groups.value.map((g) => g.color ?? ''), ...importUsedColors])
  const result = await adminRepos.groups.create({ ...buildGroupPayload(row), color })
  if (result.ok) {
    importUsedColors.push(color)
    return { ok: true }
  }
  return { ok: false, error: result.error.message }
}

const onImported = async (): Promise<void> => {
  importUsedColors = []
  await fetchAll()
}

/* ------------------------- eksport CSV ------------------------- */

/** Eksport w formacie importu (`;`, BOM, CRLF) - odwrotność importRow. */
const exportGroups = async (): Promise<void> => {
  const result = await adminRepos.groups.list(pilgrimageId.value, { page: 1, perPage: 500 })
  if (!result.ok) {
    Notify.create({ type: 'negative', message: result.error.message })
    return
  }
  const csv = toCsv(
    result.data.map((group) => ({
      name: group.name,
      leaderName: group.leaderName ?? '',
      leaderPhone: group.leaderPhone ?? '',
      capacity: group.capacity === undefined ? '' : String(group.capacity),
    })),
    importColumns.value.map((column) => ({ key: column.key, label: column.label })),
  )
  const saved = await downloadCsv(`grupy-${pilgrimageId.value}.csv`, csv)
  if (!saved) {
    Notify.create({ type: 'warning', message: t('common.csvUnavailable') })
    return
  }
  Notify.create({ type: 'positive', message: t('participants.exported', { count: result.data.length }) })
}

onMounted(async () => {
  context.syncFromRoute(typeof route.params.id === 'string' ? route.params.id : '')
  await context.load()
  await fetchAll()
})

useRefreshOnResume(() => {
  if (!formOpen.value) return fetchAll()
})
</script>

<template>
  <div class="q-layout-padding">
    <p class="text-body2 text-grey-7 q-mb-md">{{ t('context.label') }}: {{ activeName }}</p>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="fetchAll" />
      </template>
    </q-banner>

    <div class="row items-center justify-between q-gutter-sm q-mb-md">
      <q-checkbox
        v-model="allSelected"
        :label="t('common.selectAll')"
        data-testid="admin-groups-select-all"
        style="min-height: 44px"
      />
      <AdminMobileSort
        v-if="isGrid"
        :columns="columns"
        :sort-by="pagination.sortBy"
        :descending="pagination.descending"
        @change="onMobileSort"
      />
      <BulkActionsBar v-if="canEdit" :count="selected.length" @delete="askBulkDelete" />
    </div>

    <div class="utd-admin-bar">
      <q-btn
        v-if="canEdit"
        color="primary"
        no-caps
        icon="mdi-plus"
        :label="t('groups.create')"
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
        data-testid="admin-groups-reorder-open"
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
          data-testid="admin-groups-import-open"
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
          data-testid="admin-groups-export"
          style="min-height: 44px"
          @click="exportGroups"
        />
      </div>
    </div>

    <q-table
      v-model:pagination="pagination"
      v-model:selected="selected"
      separator="horizontal"
      :rows="sortedGroups"
      :columns="columns"
      row-key="id"
      selection="multiple"
      :grid="isGrid"
      :rows-per-page-options="rowsPerPageOptions"
      :rows-number="total"
      :loading="loading"
      :no-data-label="t('groups.empty')"
      data-testid="admin-groups-list"
      @request="onRequest"
    >
      <template #body-cell-leader="props">
        <q-td :props="props">{{ leaderLabel(props.row) }}</q-td>
      </template>
      <template #body-cell-color="props">
        <q-td :props="props">
          <span
            v-if="props.row.color"
            class="inline-block"
            :style="{
              backgroundColor: props.row.color,
              width: '16px',
              height: '16px',
              verticalAlign: 'middle',
            }"
          />
        </q-td>
      </template>
      <template #body-cell-features="props">
        <q-td :props="props" :data-testid="`admin-group-features-count-${props.row.id}`">
          {{ featuresLabel(props.row) }}
        </q-td>
      </template>
      <template #body-cell-actions="props">
        <q-td :props="props" class="text-right">
          <q-btn
            v-if="canEdit"
            flat
            no-caps
            color="primary"
            icon="mdi-toggle-switch-outline"
            :label="t('groupFeatures.action')"
            style="min-height: 44px"
            :data-testid="`admin-group-features-${props.row.id}`"
            @click="openFeatures(props.row)"
          />
          <q-btn
            v-if="canEdit"
            flat
            no-caps
            color="primary"
            icon="mdi-account-plus"
            :label="t('groups.assign')"
            style="min-height: 44px"
            :data-testid="`admin-group-members-${props.row.id}`"
            @click="openMembers(props.row)"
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
            <span class="rtc-label">{{ t('groups.leaderName') }}</span>
            <span class="rtc-value">{{ leaderLabel(props.row) }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('groups.color') }}</span>
            <span class="rtc-value">
              <span
                v-if="props.row.color"
                class="inline-block"
                :style="{
                  backgroundColor: props.row.color,
                  width: '16px',
                  height: '16px',
                  verticalAlign: 'middle',
                }"
              />
              <span v-else>—</span>
            </span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('groups.participantsCount') }}</span>
            <span class="rtc-value">{{ memberCount[props.row.id] ?? 0 }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('groupFeatures.column') }}</span>
            <span class="rtc-value" :data-testid="`admin-group-features-count-${props.row.id}`">
              {{ featuresLabel(props.row) }}
            </span>
          </div>
          <template #actions>
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              color="primary"
              icon="mdi-toggle-switch-outline"
              :label="t('groupFeatures.action')"
              :data-testid="`admin-group-features-${props.row.id}`"
              @click="openFeatures(props.row)"
            />
            <q-btn
              v-if="canEdit"
              flat
              no-caps
              color="primary"
              icon="mdi-account-plus"
              :label="t('groups.assign')"
              :data-testid="`admin-group-members-${props.row.id}`"
              @click="openMembers(props.row)"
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
        <div class="full-width text-center q-pa-md">{{ t('groups.empty') }}</div>
      </template>
    </q-table>
    <div class="lt-md q-py-xl" aria-hidden="true" />

    <GroupFormDialog
      v-if="canEdit"
      v-model="formOpen"
      :pilgrimage-id="pilgrimageId"
      :group="formGroup"
      :default-sort-order="Math.max(nextSortOrder(groups), total)"
      :default-color="nextFreeColor"
      @saved="fetchAll"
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

    <GroupAddParticipantsDialog
      v-if="membersTarget && canEdit"
      v-model="membersOpen"
      :pilgrimage-id="pilgrimageId"
      :group-id="membersTarget.id"
      :group-name="membersTarget.name"
      @saved="fetchAll"
    />

    <GroupFeaturesDialog
      v-if="featuresTarget && canEdit"
      v-model="featuresOpen"
      :group="featuresTarget"
      :pilgrimage-id="pilgrimageId"
      @saved="fetchAll"
    />

    <ImportDialog
      v-if="canEdit"
      v-model="importOpen"
      :title="t('groups.title')"
      template-filename="grupy-wzor.csv"
      :columns="importColumns"
      :example-row="importExampleRow"
      :validate-row="validateImportRow"
      :import-row="importImportRow"
      @imported="onImported"
    />

    <q-dialog v-model="deleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('groups.removeTitle') }}</div>
        </q-card-section>
        <q-card-section class="q-gutter-sm">
          <div>{{ t('groups.removeConfirm', { name: deleteTarget?.name, count: deleteCount }) }}</div>
          <q-banner v-if="usage && usage.total > 0" class="bg-negative text-white" role="alert">
            {{ t('groups.contentBlocked', { count: usage.total, list: blockedKinds }) }}
          </q-banner>
          <q-banner v-if="usage && usage.chatMessages > 0" class="bg-warning">
            {{ t('groups.chatRemoved', { count: usage.chatMessages }) }}
          </q-banner>
          <q-select
            v-model="deleteMoveTo"
            :options="deleteOptions"
            emit-value
            map-options
            :label="t('groups.reassignTo')"
            outlined
            dense
            clearable
          />
          <q-btn
            flat
            no-caps
            color="primary"
            :label="t('groups.leaveWithoutGroup')"
            @click="deleteMoveTo = null"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :loading="deleteBusy"
            :disable="!usage || usage.total > 0"
            data-testid="group-delete-confirm"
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
        <q-card-section class="q-gutter-sm">
          <div>{{ t('bulk.deleteConfirm', { count: selected.length }) }}</div>
          <q-banner v-if="usage && usage.total > 0" class="bg-negative text-white" role="alert">
            {{ t('groups.contentBlocked', { count: usage.total, list: blockedKinds }) }}
          </q-banner>
          <q-banner v-if="usage && usage.chatMessages > 0" class="bg-warning">
            {{ t('groups.chatRemoved', { count: usage.chatMessages }) }}
          </q-banner>
          <q-select
            v-model="bulkMoveTo"
            :options="bulkMoveOptions"
            emit-value
            map-options
            :label="t('groups.reassignTo')"
            outlined
            dense
            clearable
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="bulkOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :loading="bulkBusy"
            :disable="!usage || usage.total > 0"
            data-testid="bulk-delete-confirm"
            @click="confirmBulkDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>
