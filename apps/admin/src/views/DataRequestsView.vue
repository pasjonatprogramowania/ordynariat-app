<script setup lang="ts">
/**
 * Wnioski o usunięcie danych (E3-14 § 3) - licznik 30 dni od daty wniosku.
 *
 * Kolor wiersza: `requestSeverity` (po 20 dniach ostrzeżenie, po terminie błąd).
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import type { DeletionRequest } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { requestSeverity } from '@/utils/gdpr'
import DeleteParticipantDialog from '@/components/gdpr/DeleteParticipantDialog.vue'

const { t } = useI18n()
const route = useRoute()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const requests = ref<DeletionRequest[]>([])
const loading = ref(false)
const error = ref('')
const filter = ref<'all' | 'active' | 'overdue'>('all')

const deleteOpen = ref(false)
const deleteTarget = ref<DeletionRequest | null>(null)

const lastNameOf = (request: DeletionRequest): string => request.participantName.split(' ')[0] ?? ''

const visible = computed((): DeletionRequest[] => {
  if (filter.value === 'active') return requests.value.filter((r) => !r.overdue)
  if (filter.value === 'overdue') return requests.value.filter((r) => r.overdue)
  return requests.value
})

const columns = computed(() => [
  {
    name: 'participant',
    label: t('dataRequests.participant'),
    field: 'participantName',
    align: 'left' as const,
  },
  { name: 'requestedAt', label: t('dataRequests.requestedAt'), field: 'requestedAt', align: 'left' as const },
  { name: 'daysLeft', label: t('dataRequests.daysLeft'), field: 'daysLeft', align: 'left' as const },
  { name: 'status', label: t('common.actions'), field: 'overdue', align: 'right' as const },
])

const fetchRequests = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    const result = await session.repos.consents.listDeletionRequests(pilgrimageId.value)
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    requests.value = result.data
  } finally {
    loading.value = false
  }
}

const askDelete = (request: DeletionRequest): void => {
  deleteTarget.value = request
  deleteOpen.value = true
}

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  await fetchRequests()
})
</script>

<template>
  <q-page padding>
    <h1 class="text-h5 q-mb-md">{{ t('dataRequests.title') }}</h1>
    <p class="text-caption text-grey-7 q-mb-md">
      {{ t('context.label') }}: {{ context.active?.name ?? pilgrimageId }}
    </p>

    <div class="row q-col-gutter-sm q-mb-md">
      <div class="col-12 col-md-4">
        <q-select
          v-model="filter"
          :options="[
            { value: 'all', label: t('dataRequests.filterAll') },
            { value: 'active', label: t('dataRequests.filterActive') },
            { value: 'overdue', label: t('dataRequests.filterOverdue') },
          ]"
          emit-value
          map-options
          :label="t('common.search')"
          outlined
          dense
        />
      </div>
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchRequests" />
      </template>
    </q-banner>

    <q-table
      separator="horizontal"
      :rows="visible"
      :columns="columns"
      row-key="participantId"
      :loading="loading"
      data-testid="admin-requests-table"
      :no-data-label="t('dataRequests.empty')"
    >
      <template #body-cell-daysLeft="props">
        <q-td :props="props">
          <q-badge
            :color="
              requestSeverity(props.row.daysLeft) === 'error'
                ? 'negative'
                : requestSeverity(props.row.daysLeft) === 'warning'
                  ? 'warning'
                  : 'positive'
            "
            :data-testid="`admin-request-days-left-${props.row.participantId}`"
          >
            {{ props.row.daysLeft }}
          </q-badge>
        </q-td>
      </template>
      <template #body-cell-status="props">
        <q-td :props="props" class="text-right">
          <span v-if="props.row.overdue" class="text-negative">{{ t('dataRequests.overdue') }}</span>
          <q-btn
            flat
            dense
            no-caps
            color="negative"
            :label="t('dataRequests.delete')"
            @click="askDelete(props.row)"
          />
        </q-td>
      </template>
    </q-table>

    <DeleteParticipantDialog
      v-model="deleteOpen"
      :participant-id="deleteTarget?.participantId ?? ''"
      :last-name="deleteTarget ? lastNameOf(deleteTarget) : ''"
      @saved="fetchRequests"
    />
  </q-page>
</template>
