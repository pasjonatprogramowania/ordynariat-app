<script setup lang="ts">
/**
 * Plan pielgrzymki (E3-09): dni z zagnieżdżonymi wydarzeniami, publikacja planu,
 * usuwanie dnia (kaskada albo przeniesienie wydarzeń do innego dnia).
 */
import { getActivePinia } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import type { Group, PilgrimageEvent, PlanDay } from '@ordynariat/shared'
import { COLLECTIONS } from '@ordynariat/shared'
import { buildFileUrl } from '@ordynariat/api-client'
import PilgrimPlanPreview from '@ordynariat/ui/PilgrimPlanPreview.vue'
import ReorderList, { type ReorderItem } from '@ordynariat/ui/ReorderList.vue'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminClient, adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'
import { useProgressiveList } from '@/composables/useProgressiveList'
import { useRefreshOnResume } from '@/composables/useRefreshOnResume'
import { downloadCsv } from '@/utils/csv'
import { formatDateTime, formatDayMonthYear } from '@/utils/dates'
import { PLAN_IMPORT_COLUMNS, exportPlanCsv, toParsedPlanRow, validatePlanRow } from '@/utils/planCsv'
import { moveItem, nextSortOrder, persistSortOrder, sortByOrder } from '@/utils/reorder'
import DayFormDialog from '@/components/content/DayFormDialog.vue'
import EventFormDialog from '@/components/content/EventFormDialog.vue'
import ImportDialog from '@/components/ImportDialog.vue'

const { t } = useI18n()
const route = useRoute()
const context = useAdminContextStore()
const session = useAdminSessionStore()
const viewMode = getActivePinia() ? useAdminViewModeStore() : { isPreview: false }
const isPreview = computed(() => viewMode.isPreview)
/** Opiekun (ADR-0042) + podgląd pielgrzyma: read-only - akcje zapisu ukryte. */
const canEdit = computed(() => session.canEdit && !isPreview.value)

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const days = ref<PlanDay[]>([])
/** Filtr „Plan wspólny” (null = wszystko) albo widok grupy (ADR-0104). */
const groups = ref<Group[]>([])
const groupFilter = ref<string | null>(null)
const groupFilterOptions = computed(() => [
  { label: t('plan.allGroups'), value: null },
  ...groups.value.map((group) => ({ label: group.name, value: group.id })),
])
/** Grupa widzi dzień wspólny i swoje dni - tak samo jak reguła API. */
const filteredDays = computed(() =>
  groupFilter.value
    ? days.value.filter((day) => {
        const assigned = day.groups ?? []
        return assigned.length === 0 || assigned.includes(groupFilter.value as string)
      })
    : days.value,
)
const {
  visibleItems: visibleDays,
  setSentinel,
  hasMore,
  reset: resetProgressive,
} = useProgressiveList(filteredDays)
/** Podgląd pielgrzyma: tylko dni opublikowane. */
const publishedDays = computed(() => days.value.filter((day) => day.isPublished))
type PlanEventItem = PilgrimageEvent & ReorderItem

const events = ref<PilgrimageEvent[]>([])
const loading = ref(false)
const reorderBusy = ref(false)
const error = ref('')
const busy = ref(false)

const eventsByDay = computed(() => {
  const grouped = new Map<string, PilgrimageEvent[]>()
  for (const event of events.value) {
    const list = grouped.get(event.day) ?? []
    list.push(event)
    grouped.set(event.day, list)
  }
  for (const [dayId, list] of grouped.entries()) {
    grouped.set(
      dayId,
      sortByOrder(list, (a, b) => a.startsAt.localeCompare(b.startsAt)),
    )
  }
  return grouped
})

/** Status publikacji: plan opublikowany, gdy każdy dzień ma isPublished. */
const allPublished = computed(() => days.value.length > 0 && days.value.every((day) => day.isPublished))

const eventsCount = computed(() => events.value.length)

/** Token plików chronionych dla miniaturek zdjęć planu (ADR-0102). */
const fileToken = ref('')
const fileTokenReady = ref(false)
const refreshFileToken = async (): Promise<void> => {
  fileTokenReady.value = false
  if (!events.value.some((event) => event.image)) {
    fileToken.value = ''
    fileTokenReady.value = true
    return
  }
  fileToken.value = await adminClient.ensureFileToken().catch(() => '')
  fileTokenReady.value = true
}
/** Adres zdjęcia wydarzenia w panelu; brak pliku = brak adresu (brak ramki). */
const eventImageUrl = (event: PilgrimageEvent): string =>
  event.image && fileTokenReady.value
    ? buildFileUrl(adminClient.url, COLLECTIONS.events, event.id, event.image, fileToken.value)
    : ''

const eventsOf = (dayId: string): PilgrimageEvent[] => {
  const list = eventsByDay.value.get(dayId) ?? []
  if (!groupFilter.value) return list
  return list.filter((event) => {
    const assigned = event.groups ?? []
    return assigned.length === 0 || assigned.includes(groupFilter.value as string)
  })
}
const reorderEventsOf = (dayId: string): PlanEventItem[] =>
  eventsOf(dayId).map((event) => ({ ...event, label: event.title }))

const fetchAll = async (silent = false): Promise<void> => {
  error.value = ''
  if (!silent) loading.value = true
  try {
    resetProgressive()
    const daysResult = await adminRepos.planDays.list(pilgrimageId.value, { sort: 'day_number' })
    if (!daysResult.ok) {
      error.value = daysResult.error.message
      return
    }
    days.value = daysResult.data
    const eventsResult = await adminRepos.events.list(pilgrimageId.value, { sort: 'sort_order,starts_at' })
    if (!eventsResult.ok) {
      error.value = eventsResult.error.message
      return
    }
    events.value = eventsResult.data
    void refreshFileToken()
  } finally {
    if (!silent) loading.value = false
  }
}

const onMoveEvent = async (dayId: string, id: string, toIndex: number): Promise<void> => {
  if (!canEdit.value || reorderBusy.value) return
  const prev = eventsOf(dayId)
  const next = moveItem(prev, id, toIndex)
  if (next.every((item, index) => item.id === prev[index]?.id)) return
  events.value = [
    ...events.value.filter((event) => event.day !== dayId),
    ...next.map((event, index) => ({ ...event, sortOrder: index })),
  ]
  reorderBusy.value = true
  try {
    const result = await persistSortOrder(prev, next, (itemId, sortOrder, expectedUpdatedAt) =>
      adminRepos.events.update(itemId, { sortOrder }, { expectedUpdatedAt }),
    )
    if (!result.ok) {
      Notify.create({ type: 'negative', message: t('reorder.failed'), position: 'top' })
      await fetchAll(true)
      return
    }
    Notify.create({ type: 'positive', message: t('reorder.saved'), position: 'top' })
    await fetchAll(true)
  } finally {
    reorderBusy.value = false
  }
}

/* ------------------------- dialogi dnia/wydarzenia ------------------------- */

const dayOpen = ref(false)
const dayTarget = ref<PlanDay | null>(null)

const openCreateDay = (): void => {
  dayTarget.value = null
  dayOpen.value = true
}

const openEditDay = (day: PlanDay): void => {
  dayTarget.value = day
  dayOpen.value = true
}

const eventOpen = ref(false)
const eventTarget = ref<PilgrimageEvent | null>(null)
const eventDay = ref<PlanDay | null>(null)

const openCreateEvent = (day: PlanDay): void => {
  eventTarget.value = null
  eventDay.value = day
  eventOpen.value = true
}

const openEditEvent = (day: PlanDay, event: PilgrimageEvent): void => {
  eventTarget.value = event
  eventDay.value = day
  eventOpen.value = true
}

const onSaved = async (): Promise<void> => {
  await fetchAll()
}

/* ------------------------- publikacja planu ------------------------- */

const publishOpen = ref(false)
const publishTarget = ref(true)

const askPublish = (published: boolean): void => {
  publishTarget.value = published
  publishOpen.value = true
}

const confirmPublish = async (): Promise<void> => {
  busy.value = true
  try {
    const result = await adminRepos.planDays.setPlanPublished(pilgrimageId.value, publishTarget.value)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    if (publishTarget.value) {
      await adminRepos.accessLogs.logClientEvent({
        action: 'publish_plan',
        pilgrimageId: pilgrimageId.value,
      })
      Notify.create({ type: 'positive', message: t('plan.publishedDone') })
    } else {
      Notify.create({ type: 'positive', message: t('common.saved') })
    }
    publishOpen.value = false
    await fetchAll()
  } finally {
    busy.value = false
  }
}

/* ------------------------- usuwanie dnia ------------------------- */

const deleteOpen = ref(false)
const deleteTarget = ref<PlanDay | null>(null)
const deleteMode = ref<'cascade' | 'move'>('cascade')
const moveTargetId = ref('')

const askDeleteDay = (day: PlanDay): void => {
  deleteTarget.value = day
  deleteMode.value = 'cascade'
  moveTargetId.value = days.value.find((candidate) => candidate.id !== day.id)?.id ?? ''
  deleteOpen.value = true
}

const confirmDeleteDay = async (): Promise<void> => {
  const target = deleteTarget.value
  if (!target) return
  if (deleteMode.value === 'move' && !moveTargetId.value) return
  busy.value = true
  try {
    const dayEvents = eventsOf(target.id)
    if (deleteMode.value === 'move') {
      // Przeniesienie: każde wydarzenie dostaje nowy dzień, potem usuwamy dzień.
      for (const event of dayEvents) {
        const result = await adminRepos.events.update(
          event.id,
          { day: moveTargetId.value },
          {
            expectedUpdatedAt: event.updatedAt,
          },
        )
        if (!result.ok) {
          Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
          return
        }
      }
    } else {
      for (const event of dayEvents) {
        const result = await adminRepos.events.remove(event.id)
        if (!result.ok) {
          Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
          return
        }
      }
    }
    const removed = await adminRepos.planDays.remove(target.id)
    if (!removed.ok) {
      Notify.create({ type: 'negative', message: removed.error.message || t('common.error') })
      return
    }
    deleteOpen.value = false
    Notify.create({ type: 'positive', message: t('common.deleted') })
    await fetchAll()
  } finally {
    busy.value = false
  }
}

const eventDeleteOpen = ref(false)
const eventDeleteTarget = ref<PilgrimageEvent | null>(null)

/** Usunięcie wydarzenia wymaga potwierdzenia - pomyłka kasuje wpis planu. */
const askDeleteEvent = (event: PilgrimageEvent): void => {
  eventDeleteTarget.value = event
  eventDeleteOpen.value = true
}

const deleteEvent = async (): Promise<void> => {
  const event = eventDeleteTarget.value
  if (!event) return
  busy.value = true
  try {
    const result = await adminRepos.events.remove(event.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message || t('common.error') })
      return
    }
    eventDeleteOpen.value = false
    Notify.create({ type: 'positive', message: t('common.deleted') })
    await fetchAll()
  } finally {
    busy.value = false
  }
}

/* ------------------------- import/eksport CSV ------------------------- */

const importOpen = ref(false)

const importExampleRow = [
  '1',
  '2026-08-01',
  'Dzień 1',
  '',
  '07:00',
  '08:00',
  'Msza poranna',
  'Sanktuarium',
  'ul. Przykładowa 1',
  'Msza na rozpoczęcie',
  '',
]

const validateImportRow = (row: Record<string, string>): string | null => validatePlanRow(row, groups.value)

/** Wiersz CSV → dzień (dopasowany po numerze i dacie) + wydarzenie planu. */
const importPlanRow = async (row: Record<string, string>): Promise<{ ok: boolean; error?: string }> => {
  const parsed = toParsedPlanRow(row, groups.value)
  let day = days.value.find(
    (candidate) => candidate.dayNumber === parsed.dayNumber && candidate.date.slice(0, 10) === parsed.date,
  )
  if (!day) {
    const created = await adminRepos.planDays.create({
      pilgrimage: pilgrimageId.value,
      date: parsed.date,
      dayNumber: parsed.dayNumber,
      title: parsed.dayTitle,
      isPublished: false,
      groups: parsed.dayGroups,
    })
    if (!created.ok) return { ok: false, error: created.error.message }
    day = created.data
    // Kolejne wiersze tego samego nowego dnia muszą go znaleźć.
    days.value = [...days.value, day]
  }
  const slugBase = parsed.eventTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  const result = await adminRepos.events.create({
    pilgrimage: pilgrimageId.value,
    day: day.id,
    slug: `${slugBase || 'wydarzenie'}-${Date.now()}`,
    title: parsed.eventTitle,
    type: 'other',
    startsAt: parsed.startsAt,
    endsAt: parsed.endsAt,
    placeName: parsed.placeName,
    address: parsed.address,
    description: parsed.description,
    groups: parsed.eventGroups,
  })
  return result.ok ? { ok: true } : { ok: false, error: result.error.message }
}

const exportPlan = async (): Promise<void> => {
  const csv = exportPlanCsv(days.value, events.value, groups.value)
  const saved = await downloadCsv('plan-pielgrzymki.csv', csv)
  if (!saved) {
    Notify.create({ type: 'warning', message: t('common.csvUnavailable') })
    return
  }
  Notify.create({ type: 'positive', message: t('plan.exported') })
}

const onImported = async (): Promise<void> => {
  Notify.create({ type: 'positive', message: t('plan.imported') })
  await fetchAll()
}

const loadGroups = async (): Promise<void> => {
  const result = await adminRepos.groups.list(pilgrimageId.value)
  groups.value = result.ok ? result.data : []
}

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  await loadGroups()
  await fetchAll()
})

watch(pilgrimageId, () => resetProgressive())

useRefreshOnResume(() => {
  if (dayOpen.value || eventOpen.value || publishOpen.value) return
  return fetchAll()
})
</script>

<template>
  <div class="q-layout-padding">
    <template v-if="!isPreview">
      <div v-if="canEdit" class="row items-center q-gutter-sm q-mb-md">
        <q-btn
          v-if="allPublished"
          outline
          no-caps
          color="primary"
          :label="t('plan.unpublish')"
          data-testid="admin-plan-publish"
          @click="askPublish(false)"
        />
        <q-btn
          v-else
          color="primary"
          no-caps
          :label="t('plan.publish')"
          data-testid="admin-plan-publish"
          @click="askPublish(true)"
        />
        <q-btn
          outline
          no-caps
          color="primary"
          icon="mdi-download"
          :label="t('plan.exportCsv')"
          style="min-height: 44px"
          data-testid="admin-plan-export"
          @click="exportPlan"
        />
        <q-btn
          outline
          no-caps
          color="primary"
          icon="mdi-upload"
          :label="t('plan.importCsv')"
          style="min-height: 44px"
          data-testid="admin-plan-import"
          @click="importOpen = true"
        />
      </div>
    </template>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="() => fetchAll()" />
      </template>
    </q-banner>

    <q-banner v-if="!context.hasContext" dense class="bg-warning text-black q-mb-md">
      {{ t('context.missing') }}. {{ t('context.missingHint') }}
    </q-banner>

    <template v-if="!isPreview">
      <q-banner v-if="context.hasContext && allPublished" dense class="bg-positive text-white q-mb-md">
        {{ t('plan.published') }}
      </q-banner>
      <q-banner v-else-if="context.hasContext" dense class="bg-info text-white q-mb-md">
        {{ t('plan.notPublished') }}
      </q-banner>

      <q-select
        v-if="groups.length > 0"
        v-model="groupFilter"
        :options="groupFilterOptions"
        emit-value
        map-options
        :label="t('plan.groupFilter')"
        outlined
        class="q-mb-md"
        data-testid="admin-plan-group-filter"
      />

      <div v-if="loading">{{ t('common.loading') }}</div>

      <q-banner v-else-if="days.length === 0" dense class="bg-info text-white">
        {{ t('plan.empty') }}
      </q-banner>

      <template v-else-if="days.length > 0">
        <q-card
          v-for="day in visibleDays"
          :key="day.id"
          class="q-mb-md"
          :data-testid="`admin-plan-day-${day.dayNumber}`"
        >
          <q-card-section>
            <div class="row items-start no-wrap q-gutter-sm">
              <div class="col">
                <div class="text-subtitle1">
                  {{ formatDayMonthYear(day.date) }} · {{ t('plan.dayNumber') }} {{ day.dayNumber }}
                </div>
                <div v-if="day.title" class="text-body2">{{ day.title }}</div>
                <div v-if="day.route" class="text-caption text-grey-7">{{ day.route }}</div>
              </div>
              <q-badge :color="day.isPublished ? 'positive' : 'grey-6'">
                {{ day.isPublished ? t('plan.published') : t('plan.notPublished') }}
              </q-badge>
            </div>
            <div v-if="canEdit" class="row justify-end q-gutter-xs q-mt-sm">
              <q-btn
                flat
                round
                icon="mdi-pencil"
                style="min-width: 44px; min-height: 44px"
                :aria-label="t('common.edit')"
                @click="openEditDay(day)"
              />
              <q-btn
                flat
                round
                icon="mdi-delete"
                color="negative"
                style="min-width: 44px; min-height: 44px"
                :aria-label="t('plan.remove')"
                @click="askDeleteDay(day)"
              />
            </div>
          </q-card-section>
          <p
            v-if="canEdit && eventsOf(day.id).length > 1"
            class="text-body2 text-grey-7 q-px-md q-pt-sm q-mb-none"
            data-testid="admin-plan-reorder-hint"
          >
            {{ t('reorder.hint') }}
          </p>
          <ReorderList
            :items="reorderEventsOf(day.id)"
            test-id-prefix="admin-plan-event-reorder"
            separator
            :readonly="!canEdit"
            :disabled="reorderBusy"
            :move-up-label="(item: PlanEventItem) => t('reorder.moveUp', { title: item.label })"
            :move-down-label="(item: PlanEventItem) => t('reorder.moveDown', { title: item.label })"
            @move="(id: string, toIndex: number) => onMoveEvent(day.id, id, toIndex)"
          >
            <template #default="{ item }">
              <div :data-testid="`admin-plan-event-${item.id}`" class="row items-start no-wrap q-gutter-sm">
                <q-img
                  v-if="eventImageUrl(item)"
                  :src="eventImageUrl(item)"
                  :alt="item.title"
                  width="56px"
                  height="56px"
                  fit="cover"
                  class="rounded-borders"
                  loading="lazy"
                  data-testid="admin-plan-event-image"
                />
                <div class="col">
                  <q-item-label>{{ item.title }}</q-item-label>
                  <q-item-label caption>
                    {{ t(`plan.eventTypes.${item.type}`) }} · {{ formatDateTime(item.startsAt)
                    }}<span v-if="item.endsAt"> – {{ formatDateTime(item.endsAt) }}</span>
                  </q-item-label>
                  <q-item-label v-if="item.placeName" caption>{{ item.placeName }}</q-item-label>
                </div>
              </div>
            </template>
            <template v-if="canEdit" #actions="{ item }">
              <q-btn
                flat
                round
                icon="mdi-pencil"
                style="min-width: 44px; min-height: 44px"
                :aria-label="t('common.edit')"
                @click="openEditEvent(day, item)"
              />
              <q-btn
                flat
                round
                icon="mdi-delete"
                color="negative"
                style="min-width: 44px; min-height: 44px"
                :aria-label="t('plan.removeEvent')"
                @click="askDeleteEvent(item)"
              />
            </template>
          </ReorderList>
          <q-card-section v-if="canEdit" class="q-pt-none">
            <q-btn
              outline
              no-caps
              color="primary"
              icon="mdi-plus"
              :label="t('plan.addEvent')"
              class="full-width"
              style="min-height: 44px"
              data-testid="admin-plan-add-event"
              @click="openCreateEvent(day)"
            />
          </q-card-section>
        </q-card>
        <div v-if="hasMore" :ref="setSentinel" aria-hidden="true" class="q-mt-sm">
          <q-skeleton type="rect" height="56px" />
        </div>
      </template>

      <div class="lt-md q-py-xl" aria-hidden="true" />

      <div v-if="canEdit" class="gt-sm row justify-end q-mt-md">
        <q-btn color="primary" no-caps icon="mdi-plus" :label="t('plan.addDay')" @click="openCreateDay" />
      </div>

      <div
        v-if="canEdit"
        class="lt-md fixed-bottom q-pa-md"
        style="
          padding-bottom: calc(16px + env(safe-area-inset-bottom));
          background: var(--q-surface);
          box-shadow: 0 -2px 8px rgba(0, 0, 0, 0.25);
        "
      >
        <q-btn
          color="primary"
          no-caps
          icon="mdi-plus"
          :label="t('plan.addDay')"
          class="full-width"
          style="min-height: 48px"
          @click="openCreateDay"
        />
      </div>

      <DayFormDialog
        v-if="canEdit"
        v-model="dayOpen"
        :pilgrimage-id="pilgrimageId"
        :day="dayTarget"
        :default-groups="groupFilter ? [groupFilter] : []"
        @saved="onSaved"
      />
      <EventFormDialog
        v-if="canEdit"
        v-model="eventOpen"
        :pilgrimage-id="pilgrimageId"
        :day-id="eventDay?.id ?? ''"
        :day-date="eventDay?.date.slice(0, 10) ?? ''"
        :event="eventTarget"
        :default-sort-order="nextSortOrder(eventDay ? eventsOf(eventDay.id) : [])"
        :default-groups="groupFilter ? [groupFilter] : []"
        @saved="onSaved"
      />

      <ImportDialog
        v-if="canEdit"
        v-model="importOpen"
        :title="t('plan.importTitle')"
        template-filename="plan-wzor.csv"
        :columns="PLAN_IMPORT_COLUMNS"
        :example-row="importExampleRow"
        :validate-row="validateImportRow"
        :import-row="importPlanRow"
        @imported="onImported"
      />

      <q-dialog v-model="publishOpen" persistent>
        <q-card style="min-width: 360px; max-width: 480px">
          <q-card-section>
            <div class="text-h6">
              {{ publishTarget ? t('plan.publish') : t('plan.unpublish') }}
            </div>
          </q-card-section>
          <q-card-section>
            {{ t('plan.publishConfirm', { days: days.length, events: eventsCount }) }}
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="publishOpen = false" />
            <q-btn
              color="primary"
              no-caps
              :label="t('common.confirm')"
              :loading="busy"
              @click="confirmPublish"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <q-dialog v-model="deleteOpen" persistent>
        <q-card style="min-width: 360px; max-width: 480px">
          <q-card-section>
            <div class="text-h6">{{ t('plan.deleteDayTitle') }}</div>
          </q-card-section>
          <q-card-section class="q-gutter-sm">
            <p>
              {{
                t('plan.deleteDayConfirm', {
                  number: deleteTarget?.dayNumber,
                  count: deleteTarget ? eventsOf(deleteTarget.id).length : 0,
                })
              }}
            </p>
            <q-option-group
              v-model="deleteMode"
              :options="[
                { label: t('plan.cascade'), value: 'cascade' },
                { label: t('plan.moveTo'), value: 'move' },
              ]"
            />
            <q-select
              v-if="deleteMode === 'move'"
              v-model="moveTargetId"
              :options="
                days
                  .filter((d) => d.id !== deleteTarget?.id)
                  .map((d) => ({ label: `${formatDayMonthYear(d.date)} · ${d.dayNumber}`, value: d.id }))
              "
              emit-value
              map-options
              :label="t('plan.moveTo')"
              outlined
              dense
            />
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="deleteOpen = false" />
            <q-btn
              color="negative"
              no-caps
              :label="t('plan.remove')"
              :loading="busy"
              :disable="deleteMode === 'move' && !moveTargetId"
              @click="confirmDeleteDay"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>
      <q-dialog v-model="eventDeleteOpen" persistent>
        <q-card style="min-width: 360px; max-width: 480px">
          <q-card-section>
            <div class="text-h6">{{ t('plan.deleteEventTitle') }}</div>
          </q-card-section>
          <q-card-section>
            {{ t('plan.deleteEventConfirm', { title: eventDeleteTarget?.title ?? '' }) }}
          </q-card-section>
          <q-card-actions align="right">
            <q-btn flat no-caps :label="t('common.cancel')" @click="eventDeleteOpen = false" />
            <q-btn
              color="negative"
              no-caps
              data-testid="admin-plan-delete-event-confirm"
              :label="t('common.delete')"
              :loading="busy"
              @click="deleteEvent"
            />
          </q-card-actions>
        </q-card>
      </q-dialog>
    </template>

    <template v-else>
      <PilgrimPlanPreview
        :days="publishedDays"
        :events-by-day="eventsByDay"
        :pilgrimage-name="context.active?.name || ''"
        :loading="loading"
        :empty-title="t('plan.empty')"
        :event-image-url="eventImageUrl"
      />
    </template>
  </div>
</template>
