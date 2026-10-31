<script setup lang="ts">
/**
 * Plan pielgrzymki - dni z zagnieżdżonymi wydarzeniami (Z-12).
 * Dzień rozwija listę wydarzeń; formularze w `q-dialog`, potwierdzenia usuwania.
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Notify } from 'quasar'
import type { EventType, PilgrimageEvent, PlanDay } from '@ordynariat/shared'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ListSkeleton from '@ordynariat/ui/ListSkeleton.vue'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { formatDate, formatDateTime } from '@/utils/dates'
import {
  EVENT_TYPES,
  eventTypeKey,
  groupEventsByDay,
  planDayFormDefaults,
  planDayToForm,
  planEventFormDefaults,
  planEventToForm,
  sortPlanDays,
  suggestEventSlug,
  toPlanDayPayload,
  toPlanEventPayload,
  validatePlanDayForm,
  validatePlanEventForm,
} from '@/utils/plan'
import type { PlanDayFormData, PlanEventFormData } from '@/utils/plan'

const { t } = useI18n()
const route = useRoute()
const session = useAdminSessionStore()
const context = useAdminContextStore()

const pilgrimageId = computed(() => String(route.params.id ?? context.activeId))

const days = ref<PlanDay[]>([])
const events = ref<PilgrimageEvent[]>([])
const loading = ref(false)
const error = ref('')

const grouped = computed(() => groupEventsByDay(events.value))
const sortedDays = computed(() => sortPlanDays(days.value))

const fetchAll = async (): Promise<void> => {
  if (!pilgrimageId.value) return
  loading.value = true
  error.value = ''
  try {
    const [dayResult, eventResult] = await Promise.all([
      session.repos.planDays.list(pilgrimageId.value, { sort: 'day_number', perPage: 100 }),
      session.repos.events.list(pilgrimageId.value, {
        sort: 'sort_order,starts_at',
        perPage: 300,
      }),
    ])
    if (!dayResult.ok) {
      error.value = dayResult.error.message
      return
    }
    if (!eventResult.ok) {
      error.value = eventResult.error.message
      return
    }
    days.value = dayResult.data
    events.value = eventResult.data
  } finally {
    loading.value = false
  }
}

onMounted(async () => {
  context.syncFromRoute(String(route.params.id ?? ''))
  await context.load()
  await fetchAll()
})

/* ------------------------- dzień: dialog ------------------------- */

const dayOpen = ref(false)
const dayEditing = ref<PlanDay | null>(null)
const dayForm = ref<PlanDayFormData>(planDayFormDefaults(1))
const dayErrors = ref<Record<string, string>>({})
const dayBusy = ref(false)

const openNewDay = (): void => {
  dayEditing.value = null
  const next = days.value.length > 0 ? Math.max(...days.value.map((d) => d.dayNumber)) + 1 : 1
  dayForm.value = planDayFormDefaults(next)
  dayErrors.value = {}
  dayOpen.value = true
}

const openEditDay = (day: PlanDay): void => {
  dayEditing.value = day
  dayForm.value = planDayToForm(day)
  dayErrors.value = {}
  dayOpen.value = true
}

const saveDay = async (): Promise<void> => {
  const errors = validatePlanDayForm(dayForm.value)
  dayErrors.value = errors
  if (Object.keys(errors).length > 0) return
  dayBusy.value = true
  try {
    const payload = toPlanDayPayload(dayForm.value, pilgrimageId.value)
    const result = dayEditing.value
      ? await session.repos.planDays.update(dayEditing.value.id, payload)
      : await session.repos.planDays.create(payload)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    dayOpen.value = false
    Notify.create({ type: 'positive', message: t('plan.daySaved') })
    await fetchAll()
  } finally {
    dayBusy.value = false
  }
}

const dayDeleteOpen = ref(false)
const dayDeleteTarget = ref<PlanDay | null>(null)
const dayDeleteBusy = ref(false)

const askDeleteDay = (day: PlanDay): void => {
  dayDeleteTarget.value = day
  dayDeleteOpen.value = true
}

const confirmDeleteDay = async (): Promise<void> => {
  const target = dayDeleteTarget.value
  if (!target) return
  const linked = (grouped.value[target.id] ?? []).length
  if (linked > 0) {
    Notify.create({ type: 'negative', message: t('plan.dayHasEvents', { count: linked }) })
    return
  }
  dayDeleteBusy.value = true
  try {
    const result = await session.repos.planDays.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    dayDeleteOpen.value = false
    Notify.create({ type: 'positive', message: t('plan.dayDeleted') })
    await fetchAll()
  } finally {
    dayDeleteBusy.value = false
  }
}

/* ------------------------- wydarzenie: dialog ------------------------- */

const eventOpen = ref(false)
const eventEditing = ref<PilgrimageEvent | null>(null)
const eventForm = ref<PlanEventFormData>(planEventFormDefaults(''))
const eventErrors = ref<Record<string, string>>({})
const eventBusy = ref(false)

const openNewEvent = (dayId: string): void => {
  eventEditing.value = null
  eventForm.value = planEventFormDefaults(dayId)
  eventErrors.value = {}
  eventOpen.value = true
}

const openEditEvent = (event: PilgrimageEvent): void => {
  eventEditing.value = event
  eventForm.value = planEventToForm(event)
  eventErrors.value = {}
  eventOpen.value = true
}

const onEventTitleInput = (): void => {
  if (eventForm.value.slugTouched) return
  eventForm.value.slug = suggestEventSlug(eventForm.value.title)
}

const saveEvent = async (): Promise<void> => {
  const errors = validatePlanEventForm(eventForm.value)
  eventErrors.value = errors
  if (Object.keys(errors).length > 0) return
  eventBusy.value = true
  try {
    const payload = toPlanEventPayload(eventForm.value, pilgrimageId.value)
    const result = eventEditing.value
      ? await session.repos.events.update(eventEditing.value.id, payload)
      : await session.repos.events.create(payload)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    eventOpen.value = false
    Notify.create({ type: 'positive', message: t('plan.eventSaved') })
    await fetchAll()
  } finally {
    eventBusy.value = false
  }
}

const eventDeleteOpen = ref(false)
const eventDeleteTarget = ref<PilgrimageEvent | null>(null)
const eventDeleteBusy = ref(false)

const askDeleteEvent = (event: PilgrimageEvent): void => {
  eventDeleteTarget.value = event
  eventDeleteOpen.value = true
}

const confirmDeleteEvent = async (): Promise<void> => {
  const target = eventDeleteTarget.value
  if (!target) return
  eventDeleteBusy.value = true
  try {
    const result = await session.repos.events.remove(target.id)
    if (!result.ok) {
      Notify.create({ type: 'negative', message: result.error.message })
      return
    }
    eventDeleteOpen.value = false
    Notify.create({ type: 'positive', message: t('plan.eventDeleted') })
    await fetchAll()
  } finally {
    eventDeleteBusy.value = false
  }
}

const err = (errors: Record<string, string>, key: string): string => (errors[key] ? t(errors[key]) : '')
</script>

<template>
  <q-page padding>
    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md">
      {{ error }}
      <template #action>
        <q-btn flat dense no-caps :label="t('common.retry')" @click="fetchAll" />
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

    <ListSkeleton v-if="loading && days.length === 0" :rows="3" />

    <EmptyState
      v-else-if="!loading && days.length === 0 && !error"
      icon="mdi-calendar-outline"
      :title="t('plan.empty')"
      :action-label="t('plan.newDay')"
      @action="openNewDay"
    />

    <q-list v-else bordered separator>
      <q-expansion-item
        v-for="day in sortedDays"
        :key="day.id"
        :label="`${t('plan.day')} ${day.dayNumber} — ${formatDate(day.date)}${day.title ? ` · ${day.title}` : ''}`"
        :caption="day.route ?? (day.isPublished ? '' : t('plan.unpublished'))"
        expand-separator
      >
        <div class="q-pa-sm">
          <q-list v-if="(grouped[day.id] ?? []).length > 0" bordered separator>
            <q-item v-for="event in grouped[day.id]" :key="event.id">
              <q-item-section>
                <q-item-label>{{ formatDateTime(event.startsAt) }} · {{ event.title }}</q-item-label>
                <q-item-label caption
                  >{{ t(eventTypeKey(event.type as EventType))
                  }}{{ event.placeName ? ` · ${event.placeName}` : '' }}</q-item-label
                >
              </q-item-section>
              <q-item-section side>
                <div class="row q-gutter-xs">
                  <q-btn
                    flat
                    dense
                    round
                    icon="mdi-pencil"
                    :aria-label="t('common.edit')"
                    @click="openEditEvent(event)"
                  />
                  <q-btn
                    flat
                    dense
                    round
                    icon="mdi-delete"
                    color="negative"
                    :aria-label="t('common.delete')"
                    @click="askDeleteEvent(event)"
                  />
                </div>
              </q-item-section>
            </q-item>
          </q-list>
          <p v-else class="text-caption text-grey-7">{{ t('plan.noEvents') }}</p>
          <div class="row items-center justify-end q-gutter-sm q-mt-sm">
            <q-badge v-if="!day.isPublished" color="grey-6">{{ t('plan.unpublished') }}</q-badge>
            <q-btn
              flat
              no-caps
              color="accent"
              icon="mdi-plus"
              :label="t('plan.newEvent')"
              @click="openNewEvent(day.id)"
            />
            <q-btn flat round icon="mdi-pencil" :aria-label="t('common.edit')" @click="openEditDay(day)" />
            <q-btn
              flat
              round
              icon="mdi-delete"
              color="negative"
              :aria-label="t('common.delete')"
              @click="askDeleteDay(day)"
            />
          </div>
        </div>
      </q-expansion-item>
    </q-list>

    <!-- Dialog dnia -->
    <q-dialog v-model="dayOpen" persistent>
      <q-card style="min-width: 360px; max-width: 520px; width: 100%">
        <q-card-section>
          <div class="text-h6">{{ dayEditing ? t('plan.editDay') : t('plan.newDay') }}</div>
        </q-card-section>
        <q-card-section class="q-gutter-sm">
          <div class="row q-col-gutter-sm">
            <div class="col-4">
              <q-input
                v-model="dayForm.dayNumber"
                :label="t('plan.dayNumber')"
                :error="Boolean(dayErrors.dayNumber)"
                :error-message="err(dayErrors, 'dayNumber')"
                outlined
                dense
                inputmode="numeric"
              />
            </div>
            <div class="col-8">
              <q-input
                v-model="dayForm.date"
                :label="t('plan.date')"
                :error="Boolean(dayErrors.date)"
                :error-message="err(dayErrors, 'date')"
                outlined
                dense
                type="date"
              />
            </div>
          </div>
          <q-input v-model="dayForm.title" :label="t('plan.dayTitle')" outlined dense />
          <q-input v-model="dayForm.route" :label="t('plan.route')" outlined dense type="textarea" />
          <q-toggle v-model="dayForm.isPublished" :label="t('plan.published')" />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="dayOpen = false" />
          <q-btn color="primary" no-caps :label="t('common.save')" :loading="dayBusy" @click="saveDay" />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <!-- Dialog wydarzenia -->
    <q-dialog v-model="eventOpen" persistent>
      <q-card style="min-width: 360px; max-width: 640px; width: 100%">
        <q-card-section>
          <div class="text-h6">{{ eventEditing ? t('plan.editEvent') : t('plan.newEvent') }}</div>
        </q-card-section>
        <q-card-section class="q-gutter-sm">
          <q-input
            v-model="eventForm.title"
            :label="t('plan.eventTitle')"
            :error="Boolean(eventErrors.title)"
            :error-message="err(eventErrors, 'title')"
            outlined
            dense
            @update:model-value="onEventTitleInput"
          />
          <q-input
            v-model="eventForm.slug"
            :label="t('common.slug')"
            :error="Boolean(eventErrors.slug)"
            :error-message="err(eventErrors, 'slug')"
            outlined
            dense
            @update:model-value="eventForm.slugTouched = true"
          />
          <div class="row q-col-gutter-sm">
            <div class="col-6">
              <q-select
                v-model="eventForm.type"
                :options="EVENT_TYPES.map((s) => ({ label: t(eventTypeKey(s)), value: s }))"
                emit-value
                map-options
                :label="t('plan.eventTypeLabel')"
                outlined
                dense
              />
            </div>
            <div class="col-6">
              <q-select
                v-model="eventForm.dayId"
                :options="
                  sortedDays.map((d) => ({
                    label: `${t('plan.day')} ${d.dayNumber} — ${formatDate(d.date)}`,
                    value: d.id,
                  }))
                "
                emit-value
                map-options
                :label="t('plan.day')"
                outlined
                dense
              />
            </div>
            <div class="col-6">
              <q-input
                v-model="eventForm.startsAt"
                :label="t('plan.startsAt')"
                :error="Boolean(eventErrors.startsAt)"
                :error-message="err(eventErrors, 'startsAt')"
                outlined
                dense
                type="datetime-local"
              />
            </div>
            <div class="col-6">
              <q-input
                v-model="eventForm.endsAt"
                :label="t('plan.endsAt')"
                outlined
                dense
                type="datetime-local"
              />
            </div>
            <div class="col-6">
              <q-input
                v-model="eventForm.lat"
                :label="t('mapPoints.lat')"
                :error="Boolean(eventErrors.lat)"
                :error-message="err(eventErrors, 'lat')"
                outlined
                dense
                inputmode="decimal"
              />
            </div>
            <div class="col-6">
              <q-input
                v-model="eventForm.lng"
                :label="t('mapPoints.lng')"
                :error="Boolean(eventErrors.lng)"
                :error-message="err(eventErrors, 'lng')"
                outlined
                dense
                inputmode="decimal"
              />
            </div>
          </div>
          <q-input v-model="eventForm.placeName" :label="t('plan.placeName')" outlined dense />
          <q-input v-model="eventForm.address" :label="t('plan.address')" outlined dense />
          <q-input
            v-model="eventForm.description"
            :label="t('plan.description')"
            outlined
            dense
            type="textarea"
          />
          <q-input
            v-model="eventForm.sortOrder"
            :label="t('plan.sortOrder')"
            outlined
            dense
            inputmode="numeric"
          />
        </q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="eventOpen = false" />
          <q-btn color="primary" no-caps :label="t('common.save')" :loading="eventBusy" @click="saveEvent" />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="dayDeleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section
          ><div class="text-h6">{{ t('plan.deleteDayTitle') }}</div></q-card-section
        >
        <q-card-section>{{
          t('plan.deleteDayConfirm', { name: `${t('plan.day')} ${dayDeleteTarget?.dayNumber}` })
        }}</q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="dayDeleteOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :loading="dayDeleteBusy"
            @click="confirmDeleteDay"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <q-dialog v-model="eventDeleteOpen" persistent>
      <q-card style="min-width: 360px; max-width: 480px">
        <q-card-section
          ><div class="text-h6">{{ t('plan.deleteEventTitle') }}</div></q-card-section
        >
        <q-card-section>{{
          t('plan.deleteEventConfirm', { name: eventDeleteTarget?.title })
        }}</q-card-section>
        <q-card-actions align="right">
          <q-btn flat no-caps :label="t('common.cancel')" @click="eventDeleteOpen = false" />
          <q-btn
            color="negative"
            no-caps
            :label="t('common.delete')"
            :loading="eventDeleteBusy"
            @click="confirmDeleteEvent"
          />
        </q-card-actions>
      </q-card>
    </q-dialog>
  </q-page>
</template>
