<script setup lang="ts">
/** Lista pielgrzymek organizatora (E3-06): filtr statusu, CRUD, archiwizacja. */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Notify } from 'quasar'
import type { Pilgrimage, PilgrimageStatus } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { PILGRIMAGE_STATUSES } from '@/utils/pilgrimages'
import { formatDayMonthYear as formatDate } from '@/utils/dates'
import PilgrimageFormDialog from '@/components/pilgrimages/PilgrimageFormDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import { useResponsiveTable } from '@/composables/useResponsiveTable'

const { t } = useI18n()
const router = useRouter()
const context = useAdminContextStore()
const session = useAdminSessionStore()
const canManage = computed(() => session.isSuperadmin)
/** Opiekun (ADR-0042): read-only - edycja i bulk ukryte, archive/delete/create już tylko superadmin. */
const canEdit = computed(() => session.canEdit)
const { isGrid } = useResponsiveTable()

const statusFilter = ref<PilgrimageStatus | null>(null)
const formOpen = ref(false)
const editTarget = ref<Pilgrimage | null>(null)
const busyId = ref('')
const bulkBusy = ref(false)

/** Zaznaczenie tabeli (jak w Uczestnikach); reload je czyści. */
const selected = ref<Pilgrimage[]>([])
/** „Zaznacz wszystkie" - tylko ZAŁADOWANE wiersze. */
const allSelected = computed({
  get: () => filtered.value.length > 0 && selected.value.length === filtered.value.length,
  set: (value: boolean) => {
    selected.value = value ? [...filtered.value] : []
  },
})

/** Opcje filtra - tylko istniejące klucze (pilgrimages.statusLabel.*). */
const statusOptions = computed(() =>
  PILGRIMAGE_STATUSES.map((s) => ({ label: t(`pilgrimages.statusLabel.${s}`), value: s })),
)

const filtered = computed(() => {
  if (!statusFilter.value) return context.available
  return context.available.filter((p) => p.status === statusFilter.value)
})

/** Kolumny tabeli; akcje w jednej kolumnie po prawej. */
const columns = computed(() => [
  { name: 'name', label: t('pilgrimages.name'), field: 'name', align: 'left' as const },
  { name: 'dates', label: t('pilgrimages.dates'), field: 'startDate', align: 'left' as const },
  { name: 'status', label: t('pilgrimages.status'), field: 'status', align: 'left' as const },
  { name: 'actions', label: t('common.actions'), field: 'id', align: 'right' as const },
])

const takenSlugs = computed(() => context.available.map((p) => p.slug))

const openCreate = (): void => {
  editTarget.value = null
  formOpen.value = true
}

const openEdit = (row: Pilgrimage): void => {
  editTarget.value = row
  formOpen.value = true
}

const openDetail = (row: Pilgrimage): void => {
  void router.push({ name: 'admin-pilgrimage', params: { id: row.id } })
}

const openParticipants = (row: Pilgrimage): void => {
  context.select(row.id)
  void router.push({ name: 'admin-participants', params: { id: row.id } })
}

const reload = async (): Promise<void> => {
  selected.value = []
  await context.load()
}

onMounted(() => {
  void reload()
})

/* ------------------------- archiwizacja ------------------------- */

const archiveOpen = ref(false)
const archiveTarget = ref<Pilgrimage | null>(null)

const askArchive = (row: Pilgrimage): void => {
  archiveTarget.value = row
  archiveOpen.value = true
}

const confirmArchive = async (): Promise<void> => {
  const target = archiveTarget.value
  if (!target) return
  busyId.value = target.id
  try {
    const result = await adminRepos.pilgrimages.archive(target.id, target.updatedAt)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    archiveOpen.value = false
    Notify.create({ type: 'positive', message: t('pilgrimages.archived') })
    await reload()
  } finally {
    busyId.value = ''
  }
}

/* ------------------------- twarde usunięcie ------------------------- */

const deleteOpen = ref(false)
const deleteTarget = ref<Pilgrimage | null>(null)
const deleteConfirm = ref('')

const askDelete = (row: Pilgrimage): void => {
  deleteTarget.value = row
  deleteConfirm.value = ''
  deleteOpen.value = true
}

/** Guzik aktywny tylko po przepisaniu nazwy (klucz validation.confirmation). */
const deleteMismatch = computed(() => deleteConfirm.value.trim() !== (deleteTarget.value?.name ?? ''))

const confirmDelete = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target || deleteMismatch.value) return
  busyId.value = target.id
  try {
    const result = await adminRepos.pilgrimages.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('common.deleted') })
    await reload()
  } finally {
    busyId.value = ''
  }
}

/* ------------------------- zbiorcze usuwanie ------------------------- */

/**
 * Tylko delete: brak sensownego celu przenosin ani flagi publikacji.
 * Pętla BEZ expectedUpdatedAt; błędy cząstkowe -> Notify + reload + clear.
 */
const bulkDeleteOpen = ref(false)

const confirmBulkDelete = async (): Promise<void> => {
  const ids = selected.value.map((row) => row.id)
  if (ids.length === 0) return
  bulkBusy.value = true
  let failed = 0
  try {
    for (const id of ids) {
      const result = await adminRepos.pilgrimages.remove(id)
      if (!result.ok) failed += 1
    }
    if (failed > 0) {
      Notify.create({ type: 'negative', message: t('bulk.failed', { count: failed }) })
    } else {
      Notify.create({ type: 'positive', message: t('bulk.deletedOk', { count: ids.length }) })
    }
  } finally {
    bulkBusy.value = false
  }
  bulkDeleteOpen.value = false
  selected.value = []
  await reload()
}
</script>

<template>
  <div class="q-layout-padding" data-testid="admin-pilgrimages-list">
    <q-banner v-if="context.error" dense class="bg-negative text-white q-mb-md">
      {{ context.error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="reload" />
      </template>
    </q-banner>

    <div class="row q-mb-md">
      <div class="col-12 col-md-4">
        <q-select
          v-model="statusFilter"
          :options="statusOptions"
          emit-value
          map-options
          :label="t('pilgrimages.statusFilter')"
          outlined
          dense
          clearable
        />
      </div>
    </div>

    <div v-if="isGrid" class="row items-center q-mb-sm">
      <q-checkbox
        v-model="allSelected"
        :label="t('common.selectAll')"
        data-testid="admin-pilgrimages-select-all"
        style="min-width: 44px; min-height: 44px"
      />
    </div>

    <div v-if="canEdit" data-testid="admin-pilgrimages-bulk">
      <BulkActionsBar :count="selected.length" @delete="bulkDeleteOpen = true" />
    </div>

    <div class="utd-admin-bar">
      <q-btn
        v-if="canManage"
        color="primary"
        no-caps
        icon="mdi-plus"
        :label="t('pilgrimages.create')"
        class="utd-admin-bar__button"
        data-testid="admin-pilgrimage-create"
        style="min-height: 44px"
        @click="openCreate"
      />
    </div>

    <q-table
      v-model:selected="selected"
      separator="horizontal"
      :rows="filtered"
      :columns="columns"
      row-key="id"
      selection="multiple"
      :loading="context.loading"
      hide-pagination
      :grid="isGrid"
      :rows-per-page-options="[0]"
      :no-data-label="t('pilgrimages.empty')"
      data-testid="admin-pilgrimages-table"
    >
      <template #body="props">
        <q-tr :props="props" :data-testid="`admin-pilgrimage-row-${props.row.id}`">
          <q-td auto-width>
            <q-checkbox v-model="props.selected" dense style="min-width: 44px; min-height: 44px" />
          </q-td>
          <q-td key="name" :props="props">{{ props.row.name }}</q-td>
          <q-td key="dates" :props="props">
            {{ formatDate(props.row.startDate) }} – {{ formatDate(props.row.endDate) }}
          </q-td>
          <q-td key="status" :props="props">
            <q-badge :color="props.row.id === context.activeId ? 'positive' : 'grey-6'">
              {{
                props.row.id === context.activeId
                  ? t('pilgrimages.active')
                  : t(`pilgrimages.statusLabel.${props.row.status}`)
              }}
            </q-badge>
          </q-td>
          <q-td key="actions" :props="props" class="text-right">
            <div class="row q-gutter-xs justify-end pilgrimage-actions">
              <q-btn
                flat
                no-caps
                color="primary"
                icon="mdi-open-in-new"
                :label="t('common.open')"
                class="q-btn--action"
                @click="openDetail(props.row)"
              />
              <q-btn
                flat
                no-caps
                color="primary"
                icon="mdi-account-group"
                :label="t('pilgrimages.participants')"
                class="q-btn--action"
                @click="openParticipants(props.row)"
              />
              <q-btn
                v-if="canEdit"
                flat
                no-caps
                color="primary"
                icon="mdi-pencil"
                :label="t('common.edit')"
                class="q-btn--action"
                @click="openEdit(props.row)"
              />
              <q-btn
                v-if="canManage"
                flat
                no-caps
                color="primary"
                icon="mdi-archive"
                :label="t('pilgrimages.archive')"
                class="q-btn--action"
                :loading="busyId === props.row.id"
                :data-testid="`admin-pilgrimage-archive-${props.row.id}`"
                @click="askArchive(props.row)"
              />
              <q-btn
                v-if="canManage"
                flat
                no-caps
                color="negative"
                icon="mdi-delete"
                :label="t('common.delete')"
                class="q-btn--action"
                :aria-label="t('pilgrimages.hardDelete')"
                :loading="busyId === props.row.id"
                :data-testid="`admin-pilgrimage-delete-${props.row.id}`"
                @click="askDelete(props.row)"
              />
            </div>
          </q-td>
        </q-tr>
      </template>
      <template #item="props">
        <ResponsiveTableCard :title="props.row.name" :testid="`admin-pilgrimage-row-${props.row.id}`">
          <template #select>
            <q-checkbox
              v-model="props.selected"
              dense
              :data-testid="`admin-pilgrimage-row-${props.row.id}-select`"
              style="min-width: 44px; min-height: 44px"
            />
          </template>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('pilgrimages.dates') }}</span>
            <span class="rtc-value">
              {{ formatDate(props.row.startDate) }} – {{ formatDate(props.row.endDate) }}
            </span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('pilgrimages.status') }}</span>
            <span class="rtc-value">
              <q-badge :color="props.row.id === context.activeId ? 'positive' : 'grey-6'">
                {{
                  props.row.id === context.activeId
                    ? t('pilgrimages.active')
                    : t(`pilgrimages.statusLabel.${props.row.status}`)
                }}
              </q-badge>
            </span>
          </div>
          <template #actions>
            <q-btn
              flat
              no-caps
              color="primary"
              icon="mdi-open-in-new"
              :label="t('common.open')"
              @click="openDetail(props.row)"
            />
            <q-btn
              flat
              no-caps
              color="primary"
              icon="mdi-account-group"
              :label="t('pilgrimages.participants')"
              @click="openParticipants(props.row)"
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
              v-if="canManage"
              flat
              no-caps
              color="primary"
              icon="mdi-archive"
              :label="t('pilgrimages.archive')"
              :loading="busyId === props.row.id"
              :data-testid="`admin-pilgrimage-archive-${props.row.id}`"
              @click="askArchive(props.row)"
            />
            <q-btn
              v-if="canManage"
              flat
              no-caps
              color="negative"
              icon="mdi-delete"
              :label="t('common.delete')"
              :aria-label="t('pilgrimages.hardDelete')"
              :loading="busyId === props.row.id"
              :data-testid="`admin-pilgrimage-delete-${props.row.id}`"
              @click="askDelete(props.row)"
            />
          </template>
        </ResponsiveTableCard>
      </template>
    </q-table>
    <div class="lt-md q-py-xl" aria-hidden="true" />

    <PilgrimageFormDialog
      v-if="canEdit"
      v-model="formOpen"
      :pilgrimage="editTarget"
      :taken-slugs="takenSlugs"
      @saved="reload"
    />

    <q-dialog v-model="archiveOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('pilgrimages.archive') }}</div>
        </q-card-section>
        <q-card-section>
          {{ t('pilgrimages.archiveConfirm', { name: archiveTarget?.name }) }}
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="archiveOpen = false" />
          <q-btn
            color="primary"
            no-caps
            :label="t('common.confirm')"
            :loading="Boolean(archiveTarget && busyId === archiveTarget.id)"
            data-testid="admin-pilgrimage-archive-submit"
            @click="confirmArchive"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="deleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section>
          <div class="text-h6">{{ t('pilgrimages.hardDelete') }}</div>
        </q-card-section>
        <q-card-section class="q-gutter-sm">
          <p>{{ t('pilgrimages.deleteBlocked') }}</p>
          <p>{{ t('pilgrimages.hardDeleteConfirm', { name: deleteTarget?.name }) }}</p>
          <q-input
            v-model="deleteConfirm"
            :label="t('pilgrimages.name')"
            outlined
            dense
            data-testid="admin-pilgrimage-delete-confirm"
            :error="deleteConfirm.length > 0 && deleteMismatch"
            :error-message="t('validation.confirmation')"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :disable="deleteMismatch"
            :loading="Boolean(deleteTarget && busyId === deleteTarget.id)"
            data-testid="admin-pilgrimage-delete-submit"
            @click="confirmDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="bulkDeleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px" data-testid="admin-pilgrimages-bulk-delete">
        <q-card-section>
          <div class="text-h6">{{ t('bulk.deleteTitle') }}</div>
        </q-card-section>
        <q-card-section>
          <p>{{ t('bulk.deleteConfirm', { count: selected.length }) }}</p>
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="bulkDeleteOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :loading="bulkBusy"
            data-testid="admin-pilgrimages-bulk-delete-confirm"
            @click="confirmBulkDelete"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </div>
</template>

<style scoped>
.q-btn--action {
  min-width: 44px;
  min-height: 44px;
}

.pilgrimage-actions {
  flex-wrap: wrap;
}
</style>
