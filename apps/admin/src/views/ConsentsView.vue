<script setup lang="ts">
/**
 * Rejestr zgód RODO (E3-14) - widok metadanych zgód, BEZ danych o zdrowiu i PESEL.
 *
 * Eksport CSV zawiera wyłącznie kolumny: participant, type, version, acceptedAt, source.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import { parseTimestamp, type ConsentEntry, type ConsentType } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useResponsiveTable } from '@/composables/useResponsiveTable'
import { downloadCsv, toCsv } from '@/utils/csv'
import PaperConsentDialog from '@/components/gdpr/PaperConsentDialog.vue'
import ResponsiveTableCard from '@/components/ResponsiveTableCard.vue'

const { t, locale } = useI18n()
const route = useRoute()
const context = useAdminContextStore()
const session = useAdminSessionStore()
/** Opiekun (ADR-0042): read-only - dodawanie zgody papierowej ukryte, rejestr i eksport zostają. */
const canEdit = computed(() => session.canEdit)

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const { rowsPerPage, rowsPerPageOptions, isGrid } = useResponsiveTable()
const items = ref<ConsentEntry[]>([])
/** Wiersze wybrane w tabeli (jak w Uczestnikach: `selection="multiple"`). */
const selected = ref<ConsentEntry[]>([])
/** „Zaznacz wszystkie" nad listą w trybie grid - tylko załadowane wiersze. */
const allSelected = computed({
  get: () => items.value.length > 0 && selected.value.length === items.value.length,
  set: (value: boolean) => {
    selected.value = value ? [...items.value] : []
  },
})
const loading = ref(false)
const error = ref('')
const pagination = ref({ page: 1, rowsPerPage: rowsPerPage.value, rowsNumber: 0 })

const typeFilter = ref<ConsentType | null>(null)
const versionFilter = ref('')
/** Fragment imienia, nazwiska lub e-maila uczestnika (filtr serwerowy). */
const participantSearch = ref('')

const paperOpen = ref(false)

const typeOptions = computed(() => [
  { value: 'processing', label: t('consents.types.processing') },
  { value: 'health_data', label: t('consents.types.health_data') },
  { value: 'photo', label: t('consents.types.photo') },
  { value: 'other', label: t('consents.types.other') },
])

/** Własna nazwa typu dla `other`; etykieta słownika dla typów stałych. */
const typeLabel = (entry: ConsentEntry): string =>
  entry.type === 'other' && entry.customType ? entry.customType : t(`consents.types.${entry.type}`)

const columns = computed(() => [
  { name: 'participant', label: t('consents.participant'), field: 'participantName', align: 'left' as const },
  { name: 'type', label: t('consents.type'), field: 'type', align: 'left' as const },
  { name: 'version', label: t('consents.version'), field: 'textVersion', align: 'left' as const },
  { name: 'acceptedAt', label: t('consents.acceptedAt'), field: 'acceptedAt', align: 'left' as const },
  { name: 'source', label: t('consents.source'), field: 'source', align: 'left' as const },
  { name: 'email', label: t('participants.email'), field: 'acceptedByEmailMasked', align: 'left' as const },
])

/** Data akceptacji w lokalnej strefie czasowej przeglądarki. */
const formatLocal = (iso: string): string => {
  if (!iso) return ''
  const date = parseTimestamp(iso)
  if (!date) return iso
  return date.toLocaleString(locale.value)
}

const fetchPage = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    const load = () =>
      adminRepos.consents.list({
        pilgrimageId: pilgrimageId.value,
        type: typeFilter.value ?? undefined,
        version: versionFilter.value.trim() || undefined,
        search: participantSearch.value.trim() || undefined,
        page: pagination.value.page,
        perPage: pagination.value.rowsPerPage,
      })
    let result = await load()
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    const totalPages = result.data.totalPages ?? 0
    if (pagination.value.page > totalPages && totalPages > 0) {
      pagination.value.page = totalPages
      result = await load()
      if (!result.ok) {
        error.value = result.error.message
        return
      }
    }
    items.value = result.data.items
    pagination.value.rowsNumber = result.data.totalItems
    selected.value = []
  } finally {
    loading.value = false
  }
}

const onRequest = (): void => {
  void fetchPage()
}

watch([typeFilter, versionFilter, participantSearch], () => {
  pagination.value.page = 1
  void fetchPage()
})

const clearFilters = (): void => {
  typeFilter.value = null
  versionFilter.value = ''
  participantSearch.value = ''
  pagination.value.page = 1
  void fetchPage()
}

/** Eksport rejestru: tylko metadane zgód, nigdy dane o zdrowiu ani PESEL. */
const exportRegister = async (): Promise<void> => {
  const result = await adminRepos.consents.list({
    pilgrimageId: pilgrimageId.value,
    type: typeFilter.value ?? undefined,
    version: versionFilter.value.trim() || undefined,
    search: participantSearch.value.trim() || undefined,
    page: 1,
    perPage: 500,
  })
  if (!result.ok) {
    Notify.create({ type: 'negative', message: result.error.message })
    return
  }
  const csv = toCsv(
    result.data.items.map((entry) => ({
      participant: entry.participantName,
      type: entry.type,
      version: entry.textVersion,
      acceptedAt: entry.acceptedAt,
      source: entry.source,
    })),
    [
      { key: 'participant', label: t('consents.participant') },
      { key: 'type', label: t('consents.type') },
      { key: 'version', label: t('consents.version') },
      { key: 'acceptedAt', label: t('consents.acceptedAt') },
      { key: 'source', label: t('consents.source') },
    ],
  )
  const saved = await downloadCsv(`zgody-${pilgrimageId.value}.csv`, csv)
  if (!saved) {
    Notify.create({ type: 'warning', message: t('consents.exportUnavailable') })
    return
  }
  await adminRepos.accessLogs.logClientEvent({
    action: 'export_consents',
    pilgrimageId: pilgrimageId.value,
    count: result.data.items.length,
  })
  Notify.create({
    type: 'positive',
    message: t('consents.exported', { count: result.data.items.length }),
  })
}

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  await fetchPage()
})
</script>

<template>
  <div class="q-layout-padding">
    <p class="text-caption text-grey-7 q-mb-md">
      {{ t('context.label') }}: {{ context.active?.name ?? pilgrimageId }}
    </p>
    <p class="text-caption text-grey-7 q-mb-md">{{ t('consents.retentionInfo') }}</p>

    <div class="row q-col-gutter-sm q-mb-md">
      <div class="col-12 col-md-3">
        <q-select
          v-model="typeFilter"
          :options="typeOptions"
          emit-value
          map-options
          :label="t('consents.type')"
          outlined
          dense
          clearable
        />
      </div>
      <div class="col-12 col-md-3">
        <q-input v-model="versionFilter" :label="t('consents.versionFilter')" outlined dense clearable />
      </div>
      <div class="col-12 col-md-3">
        <q-input
          v-model="participantSearch"
          :label="t('consents.participant')"
          outlined
          dense
          clearable
          data-testid="admin-consents-participant-filter"
        />
      </div>
      <div class="col-12 col-md-3 row q-gutter-xs justify-end">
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
          :label="t('consents.export')"
          data-testid="admin-consents-export"
          @click="exportRegister"
        />
      </div>
    </div>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchPage" />
      </template>
    </q-banner>

    <div v-if="isGrid" class="row items-center q-mb-sm">
      <q-checkbox
        v-model="allSelected"
        :label="t('common.selectAll')"
        data-testid="admin-consents-select-all"
        style="min-width: 44px; min-height: 44px"
      />
    </div>

    <div v-if="canEdit" class="utd-admin-bar">
      <q-btn
        color="primary"
        no-caps
        icon="mdi-plus"
        :label="t('consents.addPaper')"
        class="utd-admin-bar__button"
        @click="paperOpen = true"
      />
    </div>

    <q-table
      v-model:pagination="pagination"
      v-model:selected="selected"
      separator="horizontal"
      :rows="items"
      :columns="columns"
      row-key="id"
      selection="multiple"
      :grid="isGrid"
      :rows-per-page-options="rowsPerPageOptions"
      :loading="loading"
      data-testid="admin-consents-table"
      :no-data-label="t('consents.empty')"
      @request="onRequest"
    >
      <template #body-cell-participant="props">
        <q-td :props="props">
          <router-link
            :to="{ name: 'admin-participant', params: { id: props.row.participantId } }"
            :data-testid="`admin-consents-participant-${props.row.id}`"
          >
            {{ props.row.participantName }}
          </router-link>
        </q-td>
      </template>
      <template #body-cell-type="props">
        <q-td :props="props">{{ typeLabel(props.row) }}</q-td>
      </template>
      <template #body-cell-acceptedAt="props">
        <q-td :props="props">{{ formatLocal(props.row.acceptedAt) }}</q-td>
      </template>
      <template #body-cell-source="props">
        <q-td :props="props">{{ t(`consents.sources.${props.row.source}`) }}</q-td>
      </template>
      <template #item="props">
        <ResponsiveTableCard :title="props.row.participantName" :testid="`admin-row-${props.row.id}`">
          <template #select>
            <q-checkbox v-model="props.selected" dense style="min-width: 44px; min-height: 44px" />
          </template>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('consents.type') }}</span>
            <span class="rtc-value">{{ typeLabel(props.row) }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('consents.version') }}</span>
            <span class="rtc-value">{{ props.row.textVersion }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('consents.acceptedAt') }}</span>
            <span class="rtc-value">{{ formatLocal(props.row.acceptedAt) }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('consents.source') }}</span>
            <span class="rtc-value">{{ t(`consents.sources.${props.row.source}`) }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('participants.email') }}</span>
            <span class="rtc-value">{{ props.row.acceptedByEmailMasked }}</span>
          </div>
          <div class="rtc-field">
            <span class="rtc-label">{{ t('participants.detail') }}</span>
            <router-link
              :to="{ name: 'admin-participant', params: { id: props.row.participantId } }"
              :data-testid="`admin-consents-participant-${props.row.id}`"
              class="rtc-value"
            >
              {{ props.row.participantName }}
            </router-link>
          </div>
        </ResponsiveTableCard>
      </template>
    </q-table>
    <div class="lt-md q-py-xl" aria-hidden="true" />

    <PaperConsentDialog v-if="canEdit" v-model="paperOpen" :pilgrimage-id="pilgrimageId" @saved="fetchPage" />
  </div>
</template>
