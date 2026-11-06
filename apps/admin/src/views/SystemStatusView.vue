<script setup lang="ts">
/**
 * Status systemu (E3-12) - kafelki ze stanu `repos.system.status()`.
 * Auto-odświeżanie co 60 s tylko przy widocznej karcie (oszczędność baterii
 * na telefonie); przycisk ręcznego odświeżenia.
 *
 * Każdy kafelek pokazuje wartość z kontekstem, opis skąd pochodzi dana oraz
 * słowny status (ikona + tekst, nigdy sam kolor).
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SystemStatus } from '@ordynariat/shared'
import { useAdminSessionStore } from '@/stores/adminSession'
import { apiSeverity, backupSeverity, diskFreeSeverity, type StatusSeverity } from '@/utils/status'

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

/** Polska odmiana rzeczownika po liczbie: 1 pielgrzymka, 2-4 pielgrzymki, 5+ pielgrzymek. */
const plural = (count: number, one: string, few: string, many: string): string => {
  const abs = Math.abs(count)
  const last = abs % 10
  const lastTwo = abs % 100
  if (abs === 1) return one
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return few
  return many
}

/** API zwraca `n/d`, gdy nie potrafi odczytać wersji migracji. */
const migrationUnavailable = computed(() => {
  const raw = status.value?.migrationVersion?.trim() ?? ''
  return raw === '' || raw === 'n/d'
})

interface StatusMetric {
  name: string
  title: string
  value: string
  description: string
  severity: StatusSeverity
  statusText: string
}

const metrics = computed<StatusMetric[]>(() => {
  const s = status.value
  if (!s) return []

  const backupAt = s.lastBackupAt ? new Date(s.lastBackupAt) : null
  const backupDate = backupAt && !Number.isNaN(backupAt.getTime()) ? backupAt.toLocaleString() : null
  const backupLevel = backupSeverity(s.lastBackupAt)
  const diskLevel = diskFreeSeverity(s.diskFreePercent)
  const migrationMissing = migrationUnavailable.value

  return [
    {
      name: 'api',
      title: t('status.api'),
      value: s.apiHealthy ? t('status.apiOk') : t('status.apiError'),
      description:
        'Czy API odpowiedziało na zapytanie o stan systemu; sprawdzane przy każdym odświeżeniu karty.',
      severity: apiSeverity(s.apiHealthy),
      statusText: s.apiHealthy ? 'OK' : 'Błąd — brak odpowiedzi API',
    },
    {
      name: 'migration',
      title: t('status.migrations'),
      value: migrationMissing ? 'niedostępne w tym środowisku' : s.migrationVersion,
      description:
        'Numer ostatniej migracji zastosowanej w bazie; n/d oznacza, że API nie zwraca tej informacji.',
      severity: migrationMissing ? 'warning' : 'ok',
      statusText: migrationMissing ? 'Brak danych' : 'OK',
    },
    {
      name: 'pilgrimages',
      title: t('status.pilgrimages'),
      value: `${s.pilgrimagesCount} ${plural(s.pilgrimagesCount, 'pielgrzymka', 'pielgrzymki', 'pielgrzymek')} w bazie`,
      description: 'Liczba pielgrzymek zapisanych w bazie; wartość zwraca API przy odświeżeniu statusu.',
      severity: 'ok',
      statusText: 'OK',
    },
    {
      name: 'participants',
      title: t('status.participants'),
      value: `${s.participantsCount} ${plural(s.participantsCount, 'uczestnik', 'uczestnicy', 'uczestników')} łącznie`,
      description: 'Łączna liczba uczestników wszystkich pielgrzymek w bazie.',
      severity: 'ok',
      statusText: 'OK',
    },
    {
      name: 'backup',
      title: t('status.lastBackup'),
      value: backupDate ?? t('status.noBackup'),
      description:
        'Data ostatniego backupu bazy zgłoszona przez zadanie backupu; brak daty oznacza, że backup nie został wykonany.',
      severity: backupLevel,
      statusText: backupLevel === 'ok' ? 'OK' : 'Błąd — sprawdź zadanie backupu',
    },
    {
      name: 'disk',
      title: t('status.diskFree'),
      value:
        s.diskFreePercent === null || s.diskFreePercent === undefined
          ? t('status.noDisk')
          : `${s.diskFreePercent}% wolnego miejsca`,
      description:
        'Procent wolnego miejsca na dysku serwera; API nie raportuje tej wartości, gdy nie ma dostępu do dysku.',
      severity: diskLevel,
      statusText:
        diskLevel === 'ok'
          ? 'OK'
          : diskLevel === 'warning'
            ? 'Uwaga — mało wolnego miejsca'
            : s.diskFreePercent === null || s.diskFreePercent === undefined
              ? 'Błąd — API nie raportuje wolnego miejsca'
              : 'Błąd — krytycznie mało wolnego miejsca',
    },
    {
      name: 'version',
      title: t('status.adminVersion'),
      value: s.adminAppVersion,
      description:
        'Wersja zainstalowanego panelu organizatora; pochodzi z konfiguracji builda (VITE_APP_VERSION).',
      severity: 'ok',
      statusText: 'OK',
    },
  ]
})

/** Kolor i ikona statusu - zawsze z tekstem obok, nie tylko kolor. */
const severityColor = (severity: StatusSeverity): string =>
  severity === 'ok' ? 'positive' : severity === 'warning' ? 'warning' : 'negative'

const severityIcon = (severity: StatusSeverity): string =>
  severity === 'ok' ? 'mdi-check-circle' : severity === 'warning' ? 'mdi-alert' : 'mdi-alert-circle'
</script>

<template>
  <div class="q-layout-padding">
    <div class="row items-center justify-between q-mb-md">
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
      <div v-for="metric in metrics" :key="metric.name" class="col-12 col-sm-6 col-md-4">
        <q-card :data-testid="`admin-status-card-${metric.name}`" class="fit">
          <q-card-section>
            <div class="text-subtitle2">{{ metric.title }}</div>
            <div class="text-h6 q-mt-sm">{{ metric.value }}</div>
            <div class="q-mt-sm">
              <q-badge :color="severityColor(metric.severity)" class="q-py-xs q-px-sm">
                <q-icon :name="severityIcon(metric.severity)" size="14px" class="q-mr-xs" />
                {{ metric.statusText }}
              </q-badge>
            </div>
            <div class="text-caption text-grey-7 q-mt-sm">{{ metric.description }}</div>
          </q-card-section>
        </q-card>
      </div>
    </div>
  </div>
</template>
