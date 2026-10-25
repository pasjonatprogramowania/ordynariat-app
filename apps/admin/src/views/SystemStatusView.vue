<script setup lang="ts">
/**
 * Status systemu (E3-12) - kafelki ze stanu `repos.system.status()`.
 * Auto-odświeżanie co 60 s tylko przy widocznej karcie (oszczędność baterii
 * na telefonie); przycisk ręcznego odświeżenia.
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SystemStatus } from '@ordynariat/shared'
import { useAdminSessionStore } from '@/stores/adminSession'
import { apiSeverity, backupSeverity, diskFreeSeverity } from '@/utils/status'
import StatusCard from '@/components/status/StatusCard.vue'

const { t } = useI18n()
const session = useAdminSessionStore()

const status = ref<SystemStatus | null>(null)
const loading = ref(false)
const error = ref('')

const adminVersion = (): string => (import.meta.env.VITE_APP_VERSION as string | undefined) ?? '0.0.0'

const fetchStatus = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    const result = await session.repos.system.status(adminVersion())
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    status.value = result.data
  } finally {
    loading.value = false
  }
}

/** Auto-odświeżanie co 60 s, ale tylko przy widocznej karcie. */
let timer = 0
onMounted(() => {
  void fetchStatus()
  timer = window.setInterval(() => {
    if (document.visibilityState === 'visible') void fetchStatus()
  }, 60_000)
})
onUnmounted(() => {
  window.clearInterval(timer)
})

/** Brak backupu to błąd z instrukcją (organizator nie wie, czy dane są bezpieczne). */
const backupValue = computed(() => {
  const at = status.value?.lastBackupAt
  if (!at) return t('status.noBackup')
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? t('status.noBackup') : date.toLocaleString()
})

/** Brak danych o dysku to błąd - API nie raportuje wolnego miejsca. */
const diskValue = computed(() => {
  const percent = status.value?.diskFreePercent
  if (percent === null || percent === undefined) return t('status.noDisk')
  return `${percent}%`
})
</script>

<template>
  <q-page padding>
    <div class="row items-center justify-between q-mb-md">
      <h1 class="text-h5 q-ma-none">{{ t('status.title') }}</h1>
      <q-btn
        outline
        dense
        no-caps
        color="primary"
        icon="mdi-refresh"
        :label="t('status.refresh')"
        :loading="loading"
        data-testid="admin-status-refresh"
        @click="fetchStatus"
      />
    </div>
    <p class="text-caption text-grey-7 q-mb-md">{{ t('status.autoRefresh') }}</p>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchStatus" />
      </template>
    </q-banner>

    <div v-if="status" class="row q-col-gutter-md">
      <div class="col-12 col-sm-6 col-md-4">
        <StatusCard
          name="api"
          :title="t('status.api')"
          :value="t(status.apiHealthy ? 'status.apiOk' : 'status.apiError')"
          :severity="apiSeverity(status.apiHealthy)"
        />
      </div>
      <div class="col-12 col-sm-6 col-md-4">
        <StatusCard
          name="migration"
          :title="t('status.migrations')"
          :value="status.migrationVersion"
          severity="ok"
        />
      </div>
      <div class="col-12 col-sm-6 col-md-4">
        <StatusCard
          name="pilgrimages"
          :title="t('status.pilgrimages')"
          :value="String(status.pilgrimagesCount)"
          severity="ok"
        />
      </div>
      <div class="col-12 col-sm-6 col-md-4">
        <StatusCard
          name="participants"
          :title="t('status.participants')"
          :value="String(status.participantsCount)"
          severity="ok"
        />
      </div>
      <div class="col-12 col-sm-6 col-md-4">
        <StatusCard
          name="backup"
          :title="t('status.lastBackup')"
          :value="backupValue"
          :severity="backupSeverity(status.lastBackupAt)"
        />
      </div>
      <div class="col-12 col-sm-6 col-md-4">
        <StatusCard
          name="disk"
          :title="t('status.diskFree')"
          :value="diskValue"
          :severity="diskFreeSeverity(status.diskFreePercent)"
        />
      </div>
      <div class="col-12 col-sm-6 col-md-4">
        <StatusCard
          name="version"
          :title="t('status.adminVersion')"
          :value="status.adminAppVersion"
          severity="ok"
        />
      </div>
    </div>
  </q-page>
</template>
