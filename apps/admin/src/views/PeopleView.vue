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
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import PersonFormDialog from '@/components/content/PersonFormDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'

const { t } = useI18n()
const route = useRoute()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const { rowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const pagination = ref({ page: 1, rowsPerPage: rowsPerPage.value, sortBy: 'name', descending: false })

const items = ref<Person[]>([])
const loading = ref(false)
const error = ref('')
const formOpen = ref(false)
const editTarget = ref<Person | null>(null)
const deleteOpen = ref(false)
const deleteTarget = ref<Person | null>(null)
const busy = ref(false)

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
  try {
    const result = await session.repos.people.list(pilgrimageId.value, { sort: 'sort_order,name' })
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    items.value = result.data
  } finally {
    loading.value = false
  }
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
    const result = await session.repos.people.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    items.value = items.value.filter((person) => person.id !== target.id)
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('people.removed') })
  } finally {
    busy.value = false
  }
}

const activeName = computed(() => context.available.find((p) => p.id === pilgrimageId.value)?.name ?? '')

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

    <q-table
      v-model:pagination="pagination"
      separator="horizontal"
      :rows="items"
      :columns="columns"
      row-key="id"
      :grid="isGrid"
      :rows-per-page-options="rowsPerPageOptions"
      :loading="loading"
      data-testid="admin-people-list"
      :no-data-label="t('people.empty')"
    >
      <template #body-cell-actions="props">
        <q-td :props="props" class="text-right">
          <q-btn
            flat
            dense
            round
            icon="mdi-pencil"
            :aria-label="t('common.edit')"
            @click="openEdit(props.row)"
          />
          <q-btn
            flat
            dense
            round
            icon="mdi-delete"
            color="negative"
            :aria-label="t('common.delete')"
            @click="askDelete(props.row)"
          />
        </q-td>
      </template>
      <template #item="props">
        <ResponsiveTableCard :title="props.row.name">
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

    <div class="admin-actions-bar">
      <q-btn
        color="primary"
        no-caps
        icon="mdi-plus"
        :label="t('people.create')"
        class="admin-actions-bar__button"
        @click="openCreate"
      />
    </div>

    <PersonFormDialog
      v-model="formOpen"
      :pilgrimage-id="pilgrimageId"
      :person="editTarget"
      @saved="fetchList"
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
  </div>
</template>

<style scoped>
.admin-actions-bar {
  position: sticky;
  bottom: 0;
  z-index: 5;
  background: var(--q-background);
  padding: 8px 0;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.admin-actions-bar__button {
  min-height: 44px;
}

@media (max-width: 599px) {
  .admin-actions-bar__button {
    width: 100%;
  }
}
</style>
