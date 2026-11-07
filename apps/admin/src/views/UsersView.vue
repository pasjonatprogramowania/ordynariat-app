<script setup lang="ts">
/**
 * Tabela użytkowników (E3-11) - paginacja i wyszukiwanie po stronie serwera.
 * Rola `admin` i przypisanie do pielgrzymki są zarządzane tylko przez
 * superadministratora; admin pielgrzymki może przypisać konto do swojej.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AdminUser } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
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

const USER_SORT_FIELD: Readonly<Record<string, string>> = {
  createdAt: 'created',
  lastLoginAt: 'last_login_at',
}

const { rowsPerPage: responsiveRowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const pagination = ref({
  page: 1,
  rowsPerPage: responsiveRowsPerPage.value,
  sortBy: 'email',
  descending: false,
})
const search = ref('')

const roleOpen = ref(false)
const emailOpen = ref(false)
const pilgrimageOpen = ref(false)
const roleTarget = ref<AdminUser | null>(null)
const emailTarget = ref<AdminUser | null>(null)
const pilgrimageTarget = ref<AdminUser | null>(null)

/** Escapowanie cudzysłowu w filtrze PocketBase. */
const esc = (value: string): string => value.replace(/"/g, '\\"')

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
  try {
    const q = search.value.trim()
    const result = await adminRepos.users.listPage({
      page: pagination.value.page,
      perPage: pagination.value.rowsPerPage,
      sort: `${pagination.value.descending ? '-' : ''}${USER_SORT_FIELD[pagination.value.sortBy] ?? pagination.value.sortBy ?? 'email'}`,
      ...(q ? { filter: `email ~ "${esc(q)}"` } : {}),
    })
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    items.value = result.data.items
    total.value = result.data.totalItems
    pagination.value.page = result.data.page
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
      <div class="col-12 col-md-6">
        <q-input v-model="search" :label="t('users.search')" outlined dense clearable>
          <template #prepend><q-icon name="mdi-magnify" /></template>
        </q-input>
      </div>
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchPage" />
      </template>
    </q-banner>

    <q-table
      v-model:pagination="pagination"
      separator="horizontal"
      :rows="items"
      :columns="columns"
      row-key="id"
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
                dense
                round
                icon="mdi-shield-account"
                :aria-label="t('users.grant')"
                @click="openRole(props.row)"
              />
              <q-btn
                flat
                no-caps
                icon="mdi-map-marker-path"
                :label="t('users.assign')"
                @click="openPilgrimage(props.row)"
              />
              <q-btn
                flat
                dense
                round
                icon="mdi-email-edit"
                :aria-label="t('users.emailTitle')"
                @click="openEmail(props.row)"
              />
            </template>
          </q-td>
        </q-tr>
      </template>
      <template #item="props">
        <ResponsiveTableCard :title="props.row.email" :testid="`admin-user-row-${props.row.id}`">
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

    <UserPilgrimageDialog
      v-model="pilgrimageOpen"
      :user="pilgrimageTarget"
      :pilgrimages="context.available"
      :can-clear="session.isSuperadmin"
      @saved="afterSaved"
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
