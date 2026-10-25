<script setup lang="ts">
/**
 * Tabela uczestników aktywnej pielgrzymki - paginacja, sortowanie i filtry
 * po stronie serwera (E3-04). Żadnego pobierania całej kolekcji do przeglądarki.
 *
 * Edycja w dialogu (status, telefon, notatka) z walidacją zod; akcje RODO:
 * eksport JSON i usuwanie rekordu. E-mail na liście jest maskowany.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { Notify } from 'quasar'
import { participantEditSchema } from '@ordynariat/shared'
import type { Group, Participant, ParticipantStatus } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import AssignParticipantsDialog from '@/components/groups/AssignParticipantsDialog.vue'
import ExportDialog from '@/components/participants/ExportDialog.vue'
import {
  PARTICIPANT_STATUSES,
  buildParticipantFilter,
  maskEmail,
  participantStatusColor,
  participantStatusKey,
  toTableQuery,
} from '@/utils/participants'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const items = ref<Participant[]>([])
const total = ref(0)
const loading = ref(false)
const error = ref('')
/** Poprzednie dane zostają na ekranie przy błędzie odświeżenia (brak pustej tabeli). */
const keptPrevious = ref(false)
const groups = ref<Group[]>([])
const selected = ref<Participant[]>([])

const pagination = ref({ page: 1, rowsPerPage: 25, sortBy: 'lastName', descending: false })
const search = ref('')
const statusFilter = ref<ParticipantStatus | null>(null)
const groupFilter = ref<string | null>(null)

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
  { name: 'group', label: t('participants.group'), field: 'group', align: 'left' as const },
  {
    name: 'status',
    label: t('participants.status'),
    field: 'status',
    sortable: true,
    align: 'left' as const,
  },
  { name: 'phone', label: t('participants.phone'), field: 'phone', align: 'left' as const },
  { name: 'email', label: t('participants.email'), field: 'email', align: 'left' as const },
  { name: 'actions', label: t('participants.actions'), field: 'id', align: 'right' as const },
])

const fetchPage = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    const query = toTableQuery({
      page: pagination.value.page,
      perPage: pagination.value.rowsPerPage,
      sortBy: pagination.value.sortBy,
      descending: pagination.value.descending,
      filter: {
        pilgrimageId: pilgrimageId.value,
        status: statusFilter.value,
        groupId: groupFilter.value,
        search: search.value,
      },
    })
    const result = await session.repos.participants.listPage(pilgrimageId.value, {
      page: query.page,
      perPage: query.perPage,
      sort: query.sort,
      filter: query.filter,
    })
    if (!result.ok) {
      error.value = result.error.message
      keptPrevious.value = items.value.length > 0
      return
    }
    keptPrevious.value = false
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

/** Filtry resetują stronę do 1 (E3-04 § 3). */
let searchTimer = 0
watch([statusFilter, groupFilter], () => {
  pagination.value.page = 1
  void fetchPage()
})
watch(search, () => {
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    pagination.value.page = 1
    void fetchPage()
  }, 300)
})

const clearFilters = (): void => {
  search.value = ''
  statusFilter.value = null
  groupFilter.value = null
  pagination.value.page = 1
  void fetchPage()
}

/* ------------------------- edycja w dialogu ------------------------- */

const editOpen = ref(false)
const editTarget = ref<Participant | null>(null)
const editForm = ref({ status: 'pending' as ParticipantStatus, phone: '', notes: '' })
const editErrors = ref<Record<string, string>>({})
const editBusy = ref(false)

const openEdit = (row: Participant): void => {
  editTarget.value = row
  editForm.value = { status: row.status, phone: row.phone, notes: row.notes ?? '' }
  editErrors.value = {}
  editOpen.value = true
}

/**
 * Zapis edycji przez repozytorium panelu (updateAdmin) - status, telefon
 * i notatka w jednym wywołaniu; błędy pokazujemy z error.message.
 */
const saveEdit = async (): Promise<void> => {
  const target = editTarget.value
  if (!target) return
  const parsed = participantEditSchema.safeParse({ phone: editForm.value.phone.trim() })
  const errors: Record<string, string> = {}
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors[String(issue.path[0] ?? 'form')] = t(`validation.${issue.message}`)
    }
  }
  editErrors.value = errors
  if (!parsed.success) return
  editBusy.value = true
  try {
    const result = await session.repos.participants.updateAdmin(target.id, {
      status: editForm.value.status,
      phone: parsed.data.phone,
      notes: editForm.value.notes.trim() || null,
    })
    if (!result.ok) {
      editErrors.value = { form: result.error.message }
      return
    }
    const index = items.value.findIndex((p) => p.id === target.id)
    if (index >= 0) items.value[index] = result.data
    editOpen.value = false
    Notify.create({ type: 'positive', message: t('participants.saved') })
  } catch (err) {
    editErrors.value = { form: err instanceof Error ? err.message : t('participants.error') }
  } finally {
    editBusy.value = false
  }
}

/* ------------------------- zbiorcze przypisanie do grupy ------------------------- */

const assignOpen = ref(false)
const selectedIds = computed(() => selected.value.map((p) => p.id))

const afterAssign = async (): Promise<void> => {
  selected.value = []
  await fetchPage()
}

/* ------------------------- RODO: eksport CSV, usuwanie ------------------------- */

const exportOpen = ref(false)
const exportFilter = computed(() =>
  buildParticipantFilter({
    pilgrimageId: pilgrimageId.value,
    status: statusFilter.value,
    groupId: groupFilter.value,
    search: search.value,
  }),
)
const pilgrimageSlug = computed(() => context.active?.slug ?? pilgrimageId.value)

const afterExport = (): void => {
  Notify.create({ type: 'positive', message: t('participants.exported', { count: total.value }) })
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
    const result = await session.repos.participants.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    items.value = items.value.filter((p) => p.id !== target.id)
    total.value = Math.max(0, total.value - 1)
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
  const groupResult = await session.repos.groups.list(pilgrimageId.value)
  if (groupResult.ok) groups.value = groupResult.data
  await fetchPage()
})
</script>

<template>
  <q-page padding>
    <h1 class="text-h5 q-mb-xs" data-testid="admin-context-name">
      {{ t('participants.title') }} — {{ activeName || pilgrimageId }}
    </h1>
    <p class="text-caption text-grey-7 q-mb-md">{{ t('context.label') }}: {{ activeName }}</p>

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
        />
      </div>
      <div class="col-12 col-md-2 row q-gutter-xs justify-end">
        <q-btn
          v-if="selected.length > 0"
          outline
          dense
          no-caps
          color="primary"
          icon="mdi-account-group"
          :label="t('participants.assignGroup')"
          data-testid="admin-participants-assign"
          @click="assignOpen = true"
        />
        <q-btn
          flat
          dense
          no-caps
          color="primary"
          :label="t('participants.clearFilters')"
          @click="clearFilters"
        />
        <q-btn
          outline
          dense
          no-caps
          color="primary"
          icon="mdi-download"
          :label="t('common.export')"
          data-testid="admin-export-open"
          @click="exportOpen = true"
        />
      </div>
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }} {{ keptPrevious ? t('participants.keptPrevious') : '' }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchPage" />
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

    <q-table
      v-model:pagination="pagination"
      v-model:selected="selected"
      :rows="items"
      :columns="columns"
      row-key="id"
      selection="multiple"
      :rows-per-page-options="[25, 50, 100]"
      :loading="loading"
      :rows-number="total"
      binary-state-sort
      data-testid="admin-participants-table"
      :no-data-label="t('participants.title')"
      @request="onRequest"
    >
      <template #body-cell-group="props">
        <q-td :props="props">{{ groupName(props.row.group) }}</q-td>
      </template>
      <template #body-cell-status="props">
        <q-td :props="props">
          <q-badge :color="participantStatusColor(props.row.status)">
            {{ t(participantStatusKey(props.row.status)) }}
          </q-badge>
        </q-td>
      </template>
      <template #body-cell-email="props">
        <q-td :props="props">{{ maskEmail(props.row.email) }}</q-td>
      </template>
      <template #body-cell-actions="props">
        <q-td :props="props" class="text-right">
          <q-btn
            flat
            dense
            round
            icon="mdi-open-in-new"
            :aria-label="t('common.open')"
            @click="router.push({ name: 'admin-participant', params: { id: props.row.id } })"
          />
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
      <template #no-data>
        <div class="full-width text-center q-pa-md" data-testid="admin-participants-empty">
          {{ t('common.empty') }}
          <q-btn flat no-caps color="primary" :label="t('participants.clearFilters')" @click="clearFilters" />
        </div>
      </template>
    </q-table>

    <q-dialog v-model="editOpen" persistent>
      <q-card style="min-width: 360px; max-width: 520px">
        <q-card-section>
          <div class="text-h6">{{ t('participants.editTitle') }} — {{ activeName }}</div>
        </q-card-section>
        <q-card-section class="q-gutter-sm">
          <q-banner v-if="editErrors.form" dense class="bg-negative text-white">
            {{ editErrors.form }}
          </q-banner>
          <q-select
            v-model="editForm.status"
            :options="PARTICIPANT_STATUSES.map((s) => ({ label: t(participantStatusKey(s)), value: s }))"
            emit-value
            map-options
            :label="t('participants.status')"
            outlined
            dense
          />
          <q-input
            v-model="editForm.phone"
            :label="t('participants.phone')"
            :error="Boolean(editErrors.phone)"
            :error-message="editErrors.phone"
            outlined
            dense
          />
          <q-input v-model="editForm.notes" :label="t('participants.notes')" type="textarea" outlined dense />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="editOpen = false" />
          <q-btn
            color="primary"
            no-caps
            :label="t('common.save')"
            :loading="editBusy"
            data-testid="admin-participant-edit"
            @click="saveEdit"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <AssignParticipantsDialog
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
  </q-page>
</template>
