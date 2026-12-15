<script setup lang="ts">
/**
 * Tabela użytkowników (E3-11) - paginacja i wyszukiwanie po stronie serwera.
 * Rola `admin` i przypisanie do pielgrzymki są zarządzane tylko przez
 * superadministratora; admin pielgrzymki może przypisać konto do swojej.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import type { AdminUser } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import AdminMobileSort from '@/components/AdminMobileSort.vue'
import MoveDialog from '@/components/MoveDialog.vue'
import UserCreateDialog from '@/components/users/UserCreateDialog.vue'
import UserEmailDialog from '@/components/users/UserEmailDialog.vue'
import UserPilgrimageDialog from '@/components/users/UserPilgrimageDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'
import UserRoleDialog from '@/components/users/UserRoleDialog.vue'
import { formatDateTime as formatDate } from '@/utils/dates'

const { t } = useI18n()
const context = useAdminContextStore()
const session = useAdminSessionStore()

const items = ref<AdminUser[]>([])
const total = ref(0)
const loading = ref(false)
const error = ref('')
const selected = ref<AdminUser[]>([])

/** Zaznaczenie wszystkich ZAŁADOWANYCH wierszy (paginacja serwerowa - bez dociągania bazy). */
const allSelected = computed({
  get: () => items.value.length > 0 && selected.value.length === items.value.length,
  set: (value: boolean) => {
    selected.value = value ? [...items.value] : []
  },
})

const isSelected = (row: AdminUser): boolean => selected.value.some((item) => item.id === row.id)

const toggleRow = (row: AdminUser, value: boolean): void => {
  selected.value = value ? [...selected.value, row] : selected.value.filter((item) => item.id !== row.id)
}

const USER_SORT_FIELD: Readonly<Record<string, string>> = {
  createdAt: 'created',
  lastLoginAt: 'last_login_at',
}

const { rowsPerPage: responsiveRowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const pagination = ref({
  page: 1,
  rowsPerPage: responsiveRowsPerPage.value,
  rowsNumber: 0,
  sortBy: 'email',
  descending: false,
})
const search = ref('')
/** Panel Użytkownicy pokazuje wyłącznie personel (ADR-0046); filtr zawęża funkcję. */
const roleFilter = ref<'' | 'admin' | 'opiekun'>('')
const roleFilterOptions = computed(() => [
  { label: t('users.allRoles'), value: '' },
  { label: t('users.roles.admin'), value: 'admin' },
  { label: t('users.roles.opiekun'), value: 'opiekun' },
])

const createOpen = ref(false)
const roleOpen = ref(false)
const emailOpen = ref(false)
const pilgrimageOpen = ref(false)
const moveOpen = ref(false)
const bulkOpen = ref(false)
const bulkBusy = ref(false)
const roleTarget = ref<AdminUser | null>(null)
const emailTarget = ref<AdminUser | null>(null)
const pilgrimageTarget = ref<AdminUser | null>(null)

/** Escapowanie backslashu i cudzysłowu w filtrze PocketBase. */
const esc = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

const columns = computed(() => [
  { name: 'email', label: t('users.email'), field: 'email', sortable: true, align: 'left' as const },
  { name: 'role', label: t('users.role'), field: 'role', sortable: true, align: 'left' as const },
  {
    name: 'assignedPilgrimage',
    label: t('users.pilgrimage'),
    field: 'assignedPilgrimage',
    align: 'left' as const,
    headerClasses: 'gt-xs',
  },
  {
    name: 'createdAt',
    label: t('users.createdAt'),
    field: 'createdAt',
    sortable: true,
    align: 'left' as const,
    headerClasses: 'gt-xs',
  },
  {
    name: 'lastLoginAt',
    label: t('users.lastLoginAt'),
    field: 'lastLoginAt',
    align: 'left' as const,
    headerClasses: 'gt-xs',
  },
  { name: 'actions', label: t('common.actions'), field: 'id', align: 'right' as const },
])

const fetchPage = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  selected.value = []
  try {
    const q = search.value.trim()
    // ADR-0046: panel Użytkownicy = personel; uczestnicy są w panelu Uczestnicy.
    // Zakres widoku: aktywna pielgrzymka albo brak przypisania (superadmin
    // przeglądający pielgrzymkę A nie widzi personelu pielgrzymki B).
    const filters: string[] = ['role != "user"']
    // Bez wybranej pielgrzymki panel nie ma kontekstu do zawężenia.
    if (context.activeId) {
      filters.push(`(assigned_pilgrimage = "${esc(context.activeId)}" || assigned_pilgrimage = "")`)
    }
    if (roleFilter.value) filters.push(`role = "${roleFilter.value}"`)
    if (q) filters.push(`email ~ "${esc(q)}"`)
    const load = () =>
      adminRepos.users.listPage({
        page: pagination.value.page,
        perPage: pagination.value.rowsPerPage,
        sort: `${pagination.value.descending ? '-' : ''}${USER_SORT_FIELD[pagination.value.sortBy] ?? pagination.value.sortBy ?? 'email'}`,
        filter: filters.join(' && '),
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

/** Wyszukiwanie z debounce 300 ms; zmiana frazy resetuje stronę do 1. */
let searchTimer = 0
watch(search, () => {
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    pagination.value.page = 1
    void fetchPage()
  }, 300)
})

watch(roleFilter, () => {
  pagination.value.page = 1
  void fetchPage()
})

const openRole = (row: AdminUser): void => {
  roleTarget.value = row
  roleOpen.value = true
}

const openEmail = (row: AdminUser): void => {
  emailTarget.value = row
  emailOpen.value = true
}

const openPilgrimage = (row: AdminUser): void => {
  pilgrimageTarget.value = row
  pilgrimageOpen.value = true
}

/** Po operacji odśwież listę; błędy pokazuje dialog przez Notify. */
const afterSaved = async (): Promise<void> => {
  await fetchPage()
}

/** Po utworzeniu konta pokaż je od razu: strona 1, sortowanie od najnowszych. */
const afterCreated = async (): Promise<void> => {
  pagination.value = { ...pagination.value, page: 1, sortBy: 'createdAt', descending: true }
  await fetchPage()
}

const askBulkDelete = (): void => {
  bulkOpen.value = true
}

/** Pętla zbiorcza BEZ expectedUpdatedAt; błędy cząstkowe nie blokują reszty. */
const confirmBulkDelete = async (): Promise<void> => {
  const ids = selected.value.map((user) => user.id)
  if (ids.length === 0) return
  bulkBusy.value = true
  try {
    let failed = 0
    for (const id of ids) {
      const result = await adminRepos.users.remove(id)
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

/** Zbiorcze przypisanie kont do pielgrzymki (bez expectedUpdatedAt). */
const onMoveSave = async (pilgrimageId: string): Promise<void> => {
  const ids = selected.value.map((user) => user.id)
  if (ids.length === 0) return
  let failed = 0
  for (const id of ids) {
    const result = await adminRepos.users.assignPilgrimage(id, pilgrimageId)
    if (!result.ok) failed += 1
  }
  if (failed > 0) {
    Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
  } else {
    Notify.create({ type: 'positive', message: t('bulk.savedOk', { count: ids.length }) })
  }
  await fetchPage()
}

const roleOf = (row: AdminUser): string => t(`users.roles.${row.role}`)

const pilgrimageName = (id?: string): string =>
  context.available.find((pilgrimage) => pilgrimage.id === id)?.name ?? t('users.unassigned')

onMounted(() => {
  void context.load()
  void fetchPage()
})

useRefreshOnResume(() => fetchPage())
</script>

<template>
  <div class="q-layout-padding">
    <div class="row q-col-gutter-sm q-mb-md">
      <div class="col-12 col-md-5">
        <q-input v-model="search" :label="t('users.search')" outlined dense clearable>
          <template #prepend><q-icon name="mdi-magnify" /></template>
        </q-input>
      </div>
      <div class="col-12 col-md-4">
        <q-select
          v-model="roleFilter"
          :options="roleFilterOptions"
          emit-value
          map-options
          :label="t('users.roleFilter')"
          outlined
          dense
          data-testid="admin-users-role-filter"
        />
      </div>
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="fetchPage" />
      </template>
    </q-banner>

    <div class="row items-center justify-between q-gutter-sm q-mb-md">
      <q-checkbox
        v-model="allSelected"
        :label="t('common.selectAll')"
        data-testid="admin-users-select-all"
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
        :count="selected.length"
        show-assign
        @assign="moveOpen = true"
        @delete="askBulkDelete"
      />
    </div>

    <div class="utd-admin-bar">
      <q-btn
        color="primary"
        no-caps
        icon="mdi-account-plus"
        label="Dodaj użytkownika"
        class="utd-admin-bar__button"
        data-testid="admin-users-add"
        style="min-height: 44px"
        @click="createOpen = true"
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
      wrap-cells
      :grid="isGrid"
      :rows-per-page-options="rowsPerPageOptions"
      :loading="loading"
      :rows-number="total"
      binary-state-sort
      data-testid="admin-users-table"
      :no-data-label="t('users.empty')"
      @request="onRequest"
    >
      <template #body="props">
        <q-tr :props="props" :data-testid="`admin-user-row-${props.row.id}`">
          <q-td auto-width>
            <q-checkbox
              :model-value="isSelected(props.row)"
              dense
              style="min-width: 44px; min-height: 44px"
              @update:model-value="(value) => toggleRow(props.row, Boolean(value))"
            />
          </q-td>
          <q-td key="email" :props="props">{{ props.row.email }}</q-td>
          <q-td key="role" :props="props">
            <q-badge :color="props.row.role === 'admin' ? 'primary' : 'grey-6'">
              {{ roleOf(props.row) }}
            </q-badge>
          </q-td>
          <q-td key="assignedPilgrimage" :props="props" class="gt-xs">
            <span :class="{ 'text-grey-7': !props.row.assignedPilgrimage }">
              {{ pilgrimageName(props.row.assignedPilgrimage) }}
            </span>
          </q-td>
          <q-td key="createdAt" :props="props" class="gt-xs">{{ formatDate(props.row.createdAt) }}</q-td>
          <q-td key="lastLoginAt" :props="props" class="gt-xs">{{ formatDate(props.row.lastLoginAt) }}</q-td>
          <q-td key="actions" :props="props" class="text-right">
            <q-btn-dropdown
              v-if="$q.screen.lt.sm"
              flat
              round
              icon="mdi-dots-vertical"
              :aria-label="t('common.actions')"
            >
              <q-list>
                <q-item
                  v-if="session.isSuperadmin"
                  v-close-popup
                  clickable
                  :aria-label="t('users.grant')"
                  @click="openRole(props.row)"
                >
                  <q-item-section avatar><q-icon name="mdi-shield-account" /></q-item-section>
                  <q-item-section>{{ t('users.grant') }}</q-item-section>
                </q-item>
                <q-item v-close-popup clickable @click="openPilgrimage(props.row)">
                  <q-item-section avatar><q-icon name="mdi-map-marker-path" /></q-item-section>
                  <q-item-section>{{ t('users.assign') }}</q-item-section>
                </q-item>
                <q-item v-close-popup clickable @click="openEmail(props.row)">
                  <q-item-section avatar><q-icon name="mdi-email-edit" /></q-item-section>
                  <q-item-section>{{ t('users.emailTitle') }}</q-item-section>
                </q-item>
              </q-list>
            </q-btn-dropdown>
            <template v-else>
              <q-btn
                v-if="session.isSuperadmin"
                flat
                no-caps
                color="primary"
                icon="mdi-shield-account"
                :label="t('users.grant')"
                @click="openRole(props.row)"
              />
              <q-btn
                flat
                no-caps
                color="primary"
                icon="mdi-map-marker-path"
                :label="t('users.assign')"
                @click="openPilgrimage(props.row)"
              />
              <q-btn
                flat
                no-caps
                color="primary"
                icon="mdi-email-edit"
                :label="t('users.emailTitle')"
                @click="openEmail(props.row)"
              />
            </template>
          </q-td>
        </q-tr>
      </template>
      <template #item="props">
        <ResponsiveTableCard :title="props.row.email" :testid="`admin-user-row-${props.row.id}`">
          <template #select>
            <q-checkbox
              :model-value="isSelected(props.row)"
              dense
              style="min-width: 44px; min-height: 44px"
              @update:model-value="(value) => toggleRow(props.row, Boolean(value))"
            />
          </template>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('users.role') }}</span>
            <span class="rtc-value">
              <q-badge :color="props.row.role === 'admin' ? 'primary' : 'grey-6'">
                {{ roleOf(props.row) }}
              </q-badge>
            </span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('users.pilgrimage') }}</span>
            <span class="rtc-value">{{ pilgrimageName(props.row.assignedPilgrimage) }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('users.createdAt') }}</span>
            <span class="rtc-value">{{ formatDate(props.row.createdAt) }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('users.lastLoginAt') }}</span>
            <span class="rtc-value">{{ formatDate(props.row.lastLoginAt) }}</span>
          </div>
          <template #actions>
            <q-btn
              v-if="session.isSuperadmin"
              flat
              no-caps
              color="primary"
              icon="mdi-shield-account"
              :label="t('users.grant')"
              @click="openRole(props.row)"
            />
            <q-btn
              flat
              no-caps
              color="primary"
              icon="mdi-map-marker-path"
              :label="t('users.assign')"
              @click="openPilgrimage(props.row)"
            />
            <q-btn
              flat
              no-caps
              color="primary"
              icon="mdi-email-edit"
              :label="t('users.emailTitle')"
              @click="openEmail(props.row)"
            />
          </template>
        </ResponsiveTableCard>
      </template>
    </q-table>
    <div class="lt-md q-py-xl" aria-hidden="true" />

    <UserPilgrimageDialog
      v-model="pilgrimageOpen"
      :user="pilgrimageTarget"
      :pilgrimages="context.available"
      :can-clear="session.isSuperadmin"
      @saved="afterSaved"
    />
    <MoveDialog v-model="moveOpen" @save="onMoveSave" />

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
    <UserCreateDialog
      v-model="createOpen"
      :pilgrimages="context.available"
      :pilgrimage-id="context.activeId || undefined"
      :can-grant-admin="session.isSuperadmin"
      :assigned-pilgrimage="session.user?.assignedPilgrimage"
      @saved="afterCreated"
    />
    <UserRoleDialog
      v-model="roleOpen"
      :user="roleTarget"
      :current-user-id="session.userId"
      @saved="afterSaved"
    />
    <UserEmailDialog v-model="emailOpen" :user="emailTarget" @saved="afterSaved" />
  </div>
</template>
