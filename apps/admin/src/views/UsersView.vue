<script setup lang="ts">
/**
 * Tabela użytkowników (E3-11) - paginacja i wyszukiwanie po stronie serwera.
 * Rolę `admin` nadaje się wyłącznie tutaj (nie w karcie uczestnika).
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AdminUser } from '@ordynariat/shared'
import { useAdminSessionStore } from '@/stores/adminSession'
import UserEmailDialog from '@/components/users/UserEmailDialog.vue'
import UserRoleDialog from '@/components/users/UserRoleDialog.vue'

const { t } = useI18n()
const session = useAdminSessionStore()

const items = ref<AdminUser[]>([])
const total = ref(0)
const loading = ref(false)
const error = ref('')

const pagination = ref({ page: 1, rowsPerPage: 25, sortBy: 'email', descending: false })
const search = ref('')

const roleOpen = ref(false)
const emailOpen = ref(false)
const roleTarget = ref<AdminUser | null>(null)
const emailTarget = ref<AdminUser | null>(null)

/** Escapowanie cudzysłowu w filtrze PocketBase. */
const esc = (value: string): string => value.replace(/"/g, '\\"')

const columns = computed(() => [
  { name: 'email', label: t('users.email'), field: 'email', sortable: true, align: 'left' as const },
  { name: 'role', label: t('users.role'), field: 'role', sortable: true, align: 'left' as const },
  {
    name: 'createdAt',
    label: t('users.createdAt'),
    field: 'createdAt',
    sortable: true,
    align: 'left' as const,
  },
  { name: 'lastLoginAt', label: t('users.lastLoginAt'), field: 'lastLoginAt', align: 'left' as const },
  { name: 'actions', label: t('common.actions'), field: 'id', align: 'right' as const },
])

/** Lokalny format daty - pusty, gdy brak danych. */
const formatDate = (value: string | undefined): string => {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

const fetchPage = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    const q = search.value.trim()
    const result = await session.repos.users.listPage({
      page: pagination.value.page,
      perPage: pagination.value.rowsPerPage,
      sort: `${pagination.value.descending ? '-' : ''}${pagination.value.sortBy || 'email'}`,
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

/** Po operacji odśwież listę; błędy pokazuje dialog przez Notify. */
const afterSaved = async (): Promise<void> => {
  await fetchPage()
}

const roleOf = (row: AdminUser): string => t(`users.roles.${row.role}`)

onMounted(() => {
  void fetchPage()
})
</script>

<template>
  <q-page padding>
    <h1 class="text-h5 q-mb-md">{{ t('users.title') }}</h1>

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
      :rows="items"
      :columns="columns"
      row-key="id"
      :rows-per-page-options="[25, 50, 100]"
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
          <q-td key="createdAt" :props="props">{{ formatDate(props.row.createdAt) }}</q-td>
          <q-td key="lastLoginAt" :props="props">{{ formatDate(props.row.lastLoginAt) }}</q-td>
          <q-td key="actions" :props="props" class="text-right">
            <q-btn
              flat
              dense
              round
              icon="mdi-shield-account"
              :aria-label="t('users.grant')"
              @click="openRole(props.row)"
            />
            <q-btn
              flat
              dense
              round
              icon="mdi-email-edit"
              :aria-label="t('users.emailTitle')"
              @click="openEmail(props.row)"
            />
          </q-td>
        </q-tr>
      </template>
    </q-table>

    <UserRoleDialog
      v-model="roleOpen"
      :user="roleTarget"
      :current-user-id="session.userId"
      @saved="afterSaved"
    />
    <UserEmailDialog v-model="emailOpen" :user="emailTarget" @saved="afterSaved" />
  </q-page>
</template>
