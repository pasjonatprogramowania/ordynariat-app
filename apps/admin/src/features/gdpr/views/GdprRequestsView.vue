<script setup lang="ts">
/**
 * Rejestr wniosków RODO (R-04, E3-14) - jeden rejestr dla eksportu,
 * sprostowania, usunięcia, ograniczenia i sprzeciwu. Termin 30 dni.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { DataRequest } from '@ordynariat/shared'
import { useAdminSessionStore } from '@/stores/adminSession'

const { t } = useI18n()
const session = useAdminSessionStore()

const items = ref<DataRequest[]>([])
const loading = ref(false)
const error = ref('')

const load = async (): Promise<void> => {
  loading.value = true
  error.value = ''
  try {
    const result = await session.repos.gdpr.listRequests()
    if (result.ok) items.value = result.data
    else error.value = result.error.message
  } finally {
    loading.value = false
  }
}

onMounted(() => void load())

const remaining = (item: DataRequest): string => {
  const due = Date.parse(item.dueAt)
  if (Number.isNaN(due)) return ''
  const days = Math.ceil((due - Date.now()) / (24 * 60 * 60 * 1000))
  return days >= 0 ? t('gdpr.daysLeft', { days }) : t('gdpr.overdueBy', { days: Math.abs(days) })
}

const statusColor = computed(() => (status: string): string => {
  if (status === 'done') return 'positive'
  if (status === 'overdue') return 'negative'
  return 'warning'
})

const columns = computed(() => [
  { name: 'kind', label: t('gdpr.kind'), field: 'kind', align: 'left' as const },
  { name: 'received', label: t('gdpr.received'), field: 'receivedAt', align: 'left' as const },
  { name: 'due', label: t('gdpr.due'), field: 'dueAt', align: 'left' as const },
  { name: 'status', label: t('gdpr.status'), field: 'status', align: 'left' as const },
  { name: 'notes', label: t('gdpr.notes'), field: 'notes', align: 'left' as const },
])
</script>

<template>
  <div class="q-layout-padding">
    <div class="row items-center q-mb-md">
      <h1 class="text-h5 q-mb-none">{{ t('gdpr.title') }}</h1>
      <q-space />
      <q-btn flat no-caps icon="mdi-refresh" :label="t('common.retry')" @click="load" />
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">{{ error }}</q-banner>

    <q-table
      :rows="items"
      :columns="columns"
      row-key="id"
      :loading="loading"
      :no-data-label="t('common.empty')"
      data-testid="gdpr-requests-table"
    >
      <template #body-cell-kind="props">
        <q-td :props="props">{{ t(`gdpr.kindLabel.${props.row.kind}`) }}</q-td>
      </template>
      <template #body-cell-status="props">
        <q-td :props="props">
          <q-chip dense :color="statusColor(props.row.status)" text-color="white">
            {{ t(`gdpr.statusLabel.${props.row.status}`) }}
          </q-chip>
        </q-td>
      </template>
      <template #body-cell-due="props">
        <q-td :props="props">
          {{ props.row.dueAt.slice(0, 10) }}
          <span class="text-caption text-grey-7 block">{{ remaining(props.row) }}</span>
        </q-td>
      </template>
    </q-table>
  </div>
</template>
