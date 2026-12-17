<script setup lang="ts">
/**
 * Dialog eksportu uczestników do CSV (E3-13).
 *
 * Zakres: wszyscy / zaznaczeni / bieżący filtr. Pobieranie stronami po 500;
 * błąd którejkolwiek strony przerywa eksport BEZ pobierania pliku.
 * Dane o zdrowiu wymagają celu eksportu (min. 10 znaków) i są logowane.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import type { Participant } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import { csvFilename, downloadCsv, toCsv } from '@/utils/csv'
import type { CsvColumn, CsvValue } from '@/utils/csv'
import { participantStatusKey } from '@/utils/participants'
import { formatDateTime } from '@/utils/dates'

const props = defineProps<{
  pilgrimageId: string
  pilgrimageSlug: string
  selectedIds: string[]
  filter: string
  total: number
}>()

const emit = defineEmits<{
  exported: [count: number]
}>()

const { t } = useI18n()

type Scope = 'all' | 'selected' | 'filtered'

const scope = ref<Scope>('all')
const purpose = ref('')
const includeHealth = ref(false)
const busy = ref(false)
const error = ref('')

/** Kolumny z checkboxami; domyślnie wszystkie poza notatką organizatora. */
const selectedColumns = ref<string[]>([
  'firstName',
  'lastName',
  'group',
  'status',
  'phone',
  'email',
  'consentAt',
  'birthDate',
  'shirtSize',
  'emergencyContactName',
  'emergencyContactPhone',
  'createdAt',
])

const columnOptions = computed(() => [
  { value: 'firstName', label: t('participants.firstName') },
  { value: 'lastName', label: t('participants.lastName') },
  { value: 'group', label: t('participants.group') },
  { value: 'status', label: t('participants.status') },
  { value: 'phone', label: t('participants.phone') },
  { value: 'email', label: t('participants.email') },
  { value: 'consentAt', label: t('participants.consentsAcceptedColumn') },
  { value: 'birthDate', label: t('participants.birthDate') },
  { value: 'shirtSize', label: t('participants.shirtSize') },
  { value: 'emergencyContactName', label: t('participants.emergencyContact') },
  { value: 'emergencyContactPhone', label: t('participants.emergencyContact') },
  { value: 'createdAt', label: t('participants.created') },
  { value: 'notes', label: t('participants.notes') },
])

const scopeCount = computed((): number => {
  if (scope.value === 'selected') return props.selectedIds.length
  // Zakres "filtr" i "wszyscy" korzystają z liczby wierszy tabeli.
  return props.total
})

/** Cel za krótki blokuje przycisk tylko przy eksporcie danych o zdrowiu. */
const confirmDisabled = computed(
  (): boolean => busy.value || (includeHealth.value && purpose.value.trim().length < 10),
)

const open = defineModel<boolean>({ required: true })

watch(
  () => open.value,
  (value: boolean) => {
    if (value) {
      error.value = ''
      purpose.value = ''
      includeHealth.value = false
      scope.value = props.selectedIds.length > 0 ? 'selected' : 'all'
    }
  },
)

const cellValue = (participant: Participant, groupName: string, column: string): CsvValue => {
  switch (column) {
    case 'firstName':
      return participant.firstName
    case 'lastName':
      return participant.lastName
    case 'group':
      return groupName
    case 'status':
      return t(participantStatusKey(participant.status))
    case 'phone':
      return participant.phone
    case 'email':
      return participant.email
    case 'consentAt':
      return participant.consentAt ? formatDateTime(participant.consentAt) : ''
    case 'birthDate':
      return participant.birthDate ?? ''
    case 'shirtSize':
      return participant.shirtSize ?? ''
    case 'emergencyContactName':
      return participant.emergencyContactName ?? ''
    case 'emergencyContactPhone':
      return participant.emergencyContactPhone ?? ''
    case 'createdAt':
      // Model Participant nie zawiera pola `created` (mapper je pomija),
      // więc kolumna zostaje pusta do czasu rozszerzenia kontraktu.
      return ''
    case 'notes':
      return participant.notes ?? ''
    case 'healthNotes':
      return participant.healthNotes ?? ''
    default:
      return ''
  }
}

const doExport = async (): Promise<void> => {
  error.value = ''
  busy.value = true
  try {
    // Mapowanie id grupy na nazwę do kolumny `group`.
    const groupResult = await adminRepos.groups.list(props.pilgrimageId)
    if (!groupResult.ok) {
      error.value = groupResult.error.message
      return
    }
    const groupNames = new Map(groupResult.data.map((group) => [group.id, group.name]))

    // Pobieranie stronami po 500; błąd strony = brak pliku.
    const collected: Participant[] = []
    let page = 1
    let totalPages = 1
    do {
      const pageFilter = scope.value === 'filtered' ? props.filter || undefined : undefined
      const result = await adminRepos.participants.listPage(props.pilgrimageId, {
        page,
        perPage: 500,
        sort: 'last_name',
        filter: pageFilter,
      })
      if (!result.ok) {
        error.value = result.error.message
        return
      }
      totalPages = result.data.totalPages
      collected.push(...result.data.items)
      page += 1
    } while (page <= totalPages)

    const rows =
      scope.value === 'selected' ? collected.filter((p) => props.selectedIds.includes(p.id)) : collected

    const keys = includeHealth.value ? [...selectedColumns.value, 'healthNotes'] : selectedColumns.value
    const columns: CsvColumn[] = keys.map((key) => ({
      key,
      label:
        key === 'healthNotes'
          ? t('participants.healthNotes')
          : (columnOptions.value.find((o) => o.value === key)?.label ?? key),
    }))
    const csvRows = rows.map((participant) => {
      const record: Record<string, CsvValue> = {}
      for (const key of keys) {
        record[key] = cellValue(participant, groupNames.get(participant.group ?? '') ?? '', key)
      }
      return record
    })
    const saved = await downloadCsv(csvFilename(props.pilgrimageSlug), toCsv(csvRows, columns))
    if (!saved) {
      error.value = t('export.unavailable')
      return
    }

    // Dokładnie jeden wpis w logu dostępu na udany eksport.
    await adminRepos.accessLogs.logClientEvent({
      action: 'export_participants',
      pilgrimageId: props.pilgrimageId,
      count: rows.length,
      details: purpose.value.trim(),
    })
    Notify.create({ type: 'positive', message: t('participants.exported', { count: rows.length }) })
    emit('exported', rows.length)
    open.value = false
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog v-model="open" persistent>
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ t('export.title') }}</div>
        <p class="text-caption text-grey-7">{{ t('export.warning') }}</p>
      </q-card-section>

      <q-card-section class="admin-dialog-body admin-form">
        <q-banner v-if="error" dense class="bg-negative text-white">{{ error }}</q-banner>

        <div class="text-subtitle2">{{ t('export.scope') }}</div>
        <q-option-group
          v-model="scope"
          :options="[
            { value: 'all', label: t('export.scopeAll') },
            { value: 'selected', label: t('export.scopeSelected', { count: selectedIds.length }) },
            { value: 'filtered', label: t('export.scopeFiltered', { count: total }) },
          ]"
          type="radio"
        />
        <p class="text-caption">{{ t('export.records', { count: scopeCount }) }}</p>

        <div class="text-subtitle2" data-testid="admin-export-columns">{{ t('export.columns') }}</div>
        <q-option-group v-model="selectedColumns" :options="columnOptions" type="checkbox" />
        <p class="text-caption">{{ t('export.defaultColumns') }}</p>

        <q-toggle
          v-model="includeHealth"
          :label="t('export.healthToggle')"
          data-testid="admin-export-health-toggle"
        />
        <q-input
          v-model="purpose"
          :label="t('export.purpose')"
          :hint="t('export.purposeHint')"
          :error="includeHealth && purpose.trim().length < 10"
          :error-message="t('export.purposeRequired')"
          outlined
          dense
          type="textarea"
          data-testid="admin-export-purpose"
        />
      </q-card-section>

      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="open = false" />
        <q-btn
          color="primary"
          no-caps
          :label="t('export.confirm')"
          :loading="busy"
          :disable="confirmDisabled"
          data-testid="admin-export-confirm"
          @click="doExport"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
