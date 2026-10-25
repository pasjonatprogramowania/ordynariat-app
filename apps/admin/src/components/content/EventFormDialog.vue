<script setup lang="ts">
/** Dialog wydarzenia planu (E3-09): data+godzina składane przez combineDateAndTime. */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { eventFormSchema } from '@ordynariat/shared'
import type { EventType, PilgrimageEvent } from '@ordynariat/shared'
import { useAdminSessionStore } from '@/stores/adminSession'
import { combineDateAndTime, coordinatesError, localTimeFromIso, timeRangeError } from '@/utils/plan'

const EVENT_TYPES: EventType[] = ['departure', 'mass', 'meal', 'rest', 'prayer', 'transport', 'other']

const { t } = useI18n()
const session = useAdminSessionStore()

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  dayId: string
  dayDate: string
  event?: PilgrimageEvent | null
}>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void; (e: 'saved'): void }>()

const typeOptions = computed(() =>
  EVENT_TYPES.map((value) => ({ label: t(`plan.eventTypes.${value}`), value })),
)

const form = ref({
  type: 'other' as EventType,
  title: '',
  startTime: '',
  endTime: '',
  placeName: '',
  address: '',
  lat: null as number | null,
  lng: null as number | null,
  description: '',
  tips: '',
  groups: '',
  contactName: '',
  contactRole: '',
  contactPhone: '',
})
const errors = ref<Record<string, string>>({})
const busy = ref(false)

// Edycja wypełnia pola z ISO przez localTimeFromIso; tworzenie startuje puste.
watch(
  () => props.modelValue,
  (open) => {
    if (!open) return
    errors.value = {}
    const e = props.event
    form.value = {
      type: e?.type ?? 'other',
      title: e?.title ?? '',
      startTime: localTimeFromIso(e?.startsAt),
      endTime: localTimeFromIso(e?.endsAt),
      placeName: e?.placeName ?? '',
      address: e?.address ?? '',
      lat: e?.lat ?? null,
      lng: e?.lng ?? null,
      description: e?.description ?? '',
      tips: (e?.tips ?? []).join('\n'),
      groups: (e?.groups ?? []).join(', '),
      contactName: e?.contactName ?? '',
      contactRole: e?.contactRole ?? '',
      contactPhone: e?.contactPhone ?? '',
    }
  },
)

/** Slug z tytułu + znacznik czasu - unikalny bez pytania użytkownika. */
const slugify = (title: string): string =>
  `${
    title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'wydarzenie'
  }-${Date.now().toString(36)}`

const save = async (): Promise<void> => {
  const next: Record<string, string> = {}
  const startsAt = combineDateAndTime(props.dayDate, form.value.startTime)
  const endsAt = form.value.endTime ? combineDateAndTime(props.dayDate, form.value.endTime) : undefined
  if (!startsAt) next.startAt = t('validation.startAt')
  // Współrzędne opcjonalne, ale obie muszą być poprawne naraz.
  const hasCoords = form.value.lat !== null || form.value.lng !== null
  const coordKey = hasCoords ? coordinatesError(form.value.lat, form.value.lng) : null
  if (coordKey) {
    next.lat = t(coordKey)
    next.lng = t(coordKey)
  }
  const rangeKey = startsAt || endsAt ? timeRangeError(startsAt, endsAt) : null
  if (rangeKey) next.endAt = t(rangeKey)

  const parsed = eventFormSchema.safeParse({
    pilgrimage: props.pilgrimageId,
    day: props.dayId,
    slug: props.event?.slug ?? slugify(form.value.title),
    title: form.value.title.trim(),
    type: form.value.type,
    startsAt: startsAt || '!',
    endsAt,
    placeName: form.value.placeName.trim() || undefined,
    address: form.value.address.trim() || undefined,
    lat: form.value.lat ?? undefined,
    lng: form.value.lng ?? undefined,
    description: form.value.description.trim() || undefined,
    tips: form.value.tips
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
    groups: form.value.groups
      .split(',')
      .map((group) => group.trim())
      .filter(Boolean),
    contactName: form.value.contactName.trim() || undefined,
    contactRole: form.value.contactRole.trim() || undefined,
    contactPhone: form.value.contactPhone.trim() || undefined,
  })
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? 'form')
      if (!(key in next)) {
        const raw = String(issue.message)
        next[key] = raw.startsWith('validation.') ? t(raw) : raw
      }
    }
  }
  errors.value = next
  if (!parsed.success || next.startAt || next.lat || next.lng || next.endAt) return
  busy.value = true
  try {
    const result = props.event
      ? await session.repos.events.update(props.event.id, { ...parsed.data, day: props.dayId })
      : await session.repos.events.create(parsed.data)
    if (!result.ok) {
      errors.value = { form: result.error.message || t('common.error') }
      return
    }
    Notify.create({ type: 'positive', message: t('common.saved') })
    emit('saved')
    emit('update:modelValue', false)
  } finally {
    busy.value = false
  }
}

const close = (): void => emit('update:modelValue', false)
</script>

<template>
  <q-dialog :model-value="props.modelValue" persistent @update:model-value="close">
    <q-card style="min-width: 360px; max-width: 560px">
      <q-card-section>
        <div class="text-h6">{{ props.event ? t('plan.editEvent') : t('plan.addEvent') }}</div>
      </q-card-section>
      <q-card-section>
        <q-form data-testid="admin-event-form" class="q-gutter-sm" @submit.prevent="save">
          <q-banner v-if="errors.form" dense class="bg-negative text-white">{{ errors.form }}</q-banner>
          <q-input
            v-model="form.title"
            :label="t('plan.eventTitle')"
            outlined
            dense
            :error="Boolean(errors.title)"
            :error-message="errors.title"
          />
          <q-select
            v-model="form.type"
            :options="typeOptions"
            emit-value
            map-options
            :label="t('plan.type')"
            outlined
            dense
          />
          <div class="row q-col-gutter-sm">
            <div class="col-6">
              <q-input
                v-model="form.startTime"
                type="time"
                :label="t('plan.startAt')"
                outlined
                dense
                :error="Boolean(errors.startAt)"
                :error-message="errors.startAt"
              />
            </div>
            <div class="col-6">
              <q-input
                v-model="form.endTime"
                type="time"
                :label="t('plan.endAt')"
                outlined
                dense
                clearable
                :error="Boolean(errors.endAt)"
                :error-message="errors.endAt"
              />
            </div>
          </div>
          <q-input
            v-model="form.placeName"
            :label="t('plan.place')"
            outlined
            dense
            :error="Boolean(errors.place)"
            :error-message="errors.place"
          />
          <q-input
            v-model="form.address"
            :label="t('plan.address')"
            outlined
            dense
            :error="Boolean(errors.address)"
            :error-message="errors.address"
          />
          <div class="row q-col-gutter-sm">
            <div class="col-6">
              <q-input
                v-model.number="form.lat"
                type="number"
                step="any"
                :label="t('plan.lat')"
                outlined
                dense
                clearable
                :error="Boolean(errors.lat)"
                :error-message="errors.lat"
              />
            </div>
            <div class="col-6">
              <q-input
                v-model.number="form.lng"
                type="number"
                step="any"
                :label="t('plan.lng')"
                outlined
                dense
                clearable
                :error="Boolean(errors.lng)"
                :error-message="errors.lng"
              />
            </div>
          </div>
          <q-input v-model="form.description" type="textarea" :label="t('plan.description')" outlined dense />
          <q-input
            v-model="form.tips"
            type="textarea"
            :label="t('plan.tips')"
            hint="Jedno wskazanie na wiersz"
            outlined
            dense
          />
          <q-input v-model="form.contactName" :label="t('pilgrimages.contactName')" outlined dense />
          <div class="row q-col-gutter-sm">
            <div class="col-6">
              <q-input v-model="form.contactRole" :label="t('validation.role')" outlined dense />
            </div>
            <div class="col-6">
              <q-input v-model="form.contactPhone" :label="t('pilgrimages.contactPhone')" outlined dense />
            </div>
          </div>
        </q-form>
      </q-card-section>
      <q-card-actions align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
