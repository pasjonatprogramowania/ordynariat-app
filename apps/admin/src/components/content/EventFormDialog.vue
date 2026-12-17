<script setup lang="ts">
/** Dialog wydarzenia planu (E3-09): data+godzina składane przez combineDateAndTime. */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { eventFormSchema } from '@ordynariat/shared'
import type { EventType, Group, MapPoint, Person, PilgrimageEvent } from '@ordynariat/shared'
import { COLLECTIONS } from '@ordynariat/shared'
import { buildFileUrl } from '@ordynariat/api-client'
import { toWebpFile } from '@ordynariat/ui/utils/image'
import { adminClient, adminRepos } from '@/stores/adminSession'
import { combineDateAndTime, coordinatesError, localTimeFromIso, timeRangeError } from '@/utils/plan'
import CoordinatePicker from './CoordinatePicker.vue'
import ImagePreview from './ImagePreview.vue'
import PersonSelect from './PersonSelect.vue'
import { ATTACHMENT_ACCEPT, attachmentError, firstFile } from './MediaLinksEditor.vue'

const EVENT_TYPES: EventType[] = ['departure', 'mass', 'meal', 'rest', 'prayer', 'transport', 'other']

const { t } = useI18n()

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  dayId: string
  dayDate: string
  event?: PilgrimageEvent | null
  defaultSortOrder?: number
  /** Grupy nowego wydarzenia, gdy panel jest filtrowany po grupie (ADR-0104). */
  defaultGroups?: string[]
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
  groups: [] as string[],
  contactName: '',
  contactRole: '',
  contactPhone: '',
})
const errors = ref<Record<string, string>>({})
const busy = ref(false)

const savedPoints = ref<MapPoint[]>([])
const pointsLoading = ref(false)
const pointsError = ref('')
const savedPointId = ref<string | null>(null)
const pickedPoint = ref<MapPoint | null>(null)
const mapOpen = ref(false)
const contactPersonId = ref<string | null>(null)
/** Grupy pielgrzymki do wyboru odbiorców wydarzenia (ADR-0104). */
const groups = ref<Group[]>([])
const groupOptions = computed(() => groups.value.map((group) => ({ label: group.name, value: group.id })))

const loadGroups = async (): Promise<void> => {
  groups.value = []
  if (!props.pilgrimageId) return
  const result = await adminRepos.groups.list(props.pilgrimageId)
  if (result.ok) groups.value = result.data
}

/* ------------------------------ zdjęcie (ADR-0102) ------------------------------ */
const imageFile = ref<File | File[] | null>(null)
const imageError = ref('')
/** Organizator chce usunąć zapisane zdjęcie - wyślemy puste pole. */
const removeImage = ref(false)
const fileToken = ref('')
const previewObjectUrl = ref('')

const existingImageUrl = computed(() => {
  const event = props.event
  if (!event?.image) return ''
  return buildFileUrl(adminClient.url, COLLECTIONS.events, event.id, event.image, fileToken.value)
})

/** Podgląd: wybrany plik przed wysyłką albo zapisane zdjęcie (jeśli nie usuwamy). */
const imagePreviewUrl = computed(
  () => previewObjectUrl.value || (removeImage.value ? '' : existingImageUrl.value),
)

/** Podgląd pliku z dysku; poprzedni adres zwalniamy, żeby nie wyciekał blob. */
const setPreviewObjectUrl = (file: File | null): void => {
  if (previewObjectUrl.value) URL.revokeObjectURL(previewObjectUrl.value)
  previewObjectUrl.value = file ? URL.createObjectURL(file) : ''
}

const onImagePicked = (value: File | File[] | null): void => {
  const single = firstFile(value)
  imageError.value = single ? (attachmentError(single, 'image', 'plan') ?? '') : ''
  if (imageError.value) {
    imageFile.value = null
    setPreviewObjectUrl(null)
    return
  }
  if (single) removeImage.value = false
  setPreviewObjectUrl(single)
}

const toggleRemoveImage = (): void => {
  removeImage.value = !removeImage.value
  if (!removeImage.value) return
  imageFile.value = null
  setPreviewObjectUrl(null)
}

const savedPointOptions = computed(() =>
  savedPoints.value.map((point) => ({
    label: point.category ? `${point.name} — ${t(`mapPoints.categories.${point.category}`)}` : point.name,
    value: point.id,
  })),
)

/** Pusty albo nieliczbowy wpis oznacza brak współrzędnych, nie zero. */
const coordinateValue = (value: number | null): number | null => {
  if (value === null) return null
  const text = String(value).trim()
  if (!text) return null
  const numeric = Number(text.replace(',', '.'))
  return Number.isFinite(numeric) ? numeric : null
}

const hasCoordinates = computed(
  () => coordinateValue(form.value.lat) !== null || coordinateValue(form.value.lng) !== null,
)

const coordinateText = computed(() => {
  const lat = coordinateValue(form.value.lat)
  const lng = coordinateValue(form.value.lng)
  return lat !== null && lng !== null ? `${lat}, ${lng}` : t('plan.noCoords')
})

const coords = computed({
  get: () => ({ lat: coordinateValue(form.value.lat), lng: coordinateValue(form.value.lng) }),
  set: (value: { lat: number | null; lng: number | null }) => {
    form.value.lat = value.lat
    form.value.lng = value.lng
  },
})

const loadSavedPoints = async (): Promise<void> => {
  savedPoints.value = []
  savedPointId.value = null
  pickedPoint.value = null
  pointsError.value = ''
  if (!props.pilgrimageId) return
  pointsLoading.value = true
  try {
    const result = await adminRepos.mapPoints.list(props.pilgrimageId)
    if (!result.ok) {
      pointsError.value = result.error.message || t('common.error')
      return
    }
    savedPoints.value = result.data
  } finally {
    pointsLoading.value = false
  }
}

/** Wybór zapisanego punktu uzupełnia miejsce, adres i współrzędne. */
const onSavedPointPicked = (id: string | null): void => {
  savedPointId.value = id
  const point = savedPoints.value.find((item) => item.id === id) ?? null
  pickedPoint.value = point
  if (!point) return
  form.value.placeName = point.name
  if (point.description) form.value.address = point.description
  form.value.lat = point.lat
  form.value.lng = point.lng
}

const clearCoords = (): void => {
  form.value.lat = null
  form.value.lng = null
}

/** Wybór osoby uzupełnia trzy pola kontaktu; można je potem zmienić ręcznie. */
const onPersonPicked = (person: Person | null): void => {
  form.value.contactName = person?.name ?? ''
  form.value.contactRole = person?.role ?? ''
  form.value.contactPhone = person?.phone ?? ''
}

// Edycja wypełnia pola z ISO przez localTimeFromIso; tworzenie startuje puste.
watch(
  () => props.modelValue,
  (open) => {
    if (!open) return
    errors.value = {}
    mapOpen.value = false
    contactPersonId.value = null
    imageFile.value = null
    imageError.value = ''
    removeImage.value = false
    fileToken.value = ''
    setPreviewObjectUrl(null)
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
      groups: [...(e?.groups ?? props.defaultGroups ?? [])],
      contactName: e?.contactName ?? '',
      contactRole: e?.contactRole ?? '',
      contactPhone: e?.contactPhone ?? '',
    }
    if (e?.image) {
      void adminClient
        .ensureFileToken()
        .then((token) => {
          fileToken.value = token
        })
        .catch(() => '')
    }
    void loadSavedPoints()
    void loadGroups()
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
  const lat = coordinateValue(form.value.lat)
  const lng = coordinateValue(form.value.lng)
  if (!startsAt) next.startAt = t('validation.startAt')
  // Współrzędne opcjonalne, ale obie muszą być poprawne naraz.
  const hasCoords = lat !== null || lng !== null
  const coordKey = hasCoords ? coordinatesError(lat, lng) : null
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
    lat: lat ?? undefined,
    lng: lng ?? undefined,
    description: form.value.description.trim() || undefined,
    tips: form.value.tips
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
    groups: form.value.groups,
    contactName: form.value.contactName.trim() || undefined,
    contactRole: form.value.contactRole.trim() || undefined,
    contactPhone: form.value.contactPhone.trim() || undefined,
    sortOrder: props.event?.sortOrder ?? props.defaultSortOrder,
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
    const imagePicked = firstFile(imageFile.value)
    const image = imagePicked ? await toWebpFile(imagePicked) : null
    if (image) {
      const invalid = attachmentError(image, 'image', 'plan')
      if (invalid) {
        errors.value = { form: t(invalid) }
        return
      }
    }
    // Puste pole czyści zdjęcie; zwykły update bez zdjęcia go nie rusza.
    const clearing = removeImage.value && !image && Boolean(props.event?.image)
    const payload = clearing ? { ...parsed.data, image: '' } : parsed.data
    const files = image ? { image } : {}
    const result = props.event
      ? image || clearing
        ? await adminRepos.events.updateWithFiles(props.event.id, { ...payload, day: props.dayId }, files, {
            expectedUpdatedAt: props.event.updatedAt,
          })
        : await adminRepos.events.update(
            props.event.id,
            { ...parsed.data, day: props.dayId },
            { expectedUpdatedAt: props.event.updatedAt },
          )
      : image
        ? await adminRepos.events.createWithFiles(parsed.data, files)
        : await adminRepos.events.create(parsed.data)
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
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ props.event ? t('plan.editEvent') : t('plan.addEvent') }}</div>
      </q-card-section>

      <q-card-section class="admin-dialog-body">
        <q-form data-testid="admin-event-form" class="admin-form" @submit.prevent="save">
          <q-banner v-if="errors.form" dense class="bg-negative text-white">{{ errors.form }}</q-banner>

          <q-input
            v-model="form.title"
            :label="t('plan.eventTitle')"
            outlined
            stack-label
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
            stack-label
          />
          <div class="row q-col-gutter-md">
            <div class="col-12 col-sm-6">
              <q-input
                v-model="form.startTime"
                type="time"
                :label="t('plan.startAt')"
                outlined
                stack-label
                :error="Boolean(errors.startAt)"
                :error-message="errors.startAt"
              />
            </div>
            <div class="col-12 col-sm-6">
              <q-input
                v-model="form.endTime"
                type="time"
                :label="t('plan.endAt')"
                outlined
                stack-label
                clearable
                :error="Boolean(errors.endAt)"
                :error-message="errors.endAt"
              />
            </div>
          </div>

          <q-select
            :model-value="savedPointId"
            :options="savedPointOptions"
            :label="t('plan.savedPoint')"
            emit-value
            map-options
            clearable
            outlined
            stack-label
            :loading="pointsLoading"
            :error="Boolean(pointsError)"
            :error-message="pointsError"
            @update:model-value="onSavedPointPicked"
          />
          <div v-if="pickedPoint" class="text-caption text-positive">
            {{ t('plan.savedPointHint', { name: pickedPoint.name }) }}
          </div>
          <div
            v-else-if="!pointsLoading && !pointsError && savedPoints.length === 0"
            class="text-caption text-grey-7"
          >
            {{ t('plan.noSavedPoints') }}
          </div>

          <q-input
            v-model="form.placeName"
            :label="t('plan.place')"
            outlined
            stack-label
            :error="Boolean(errors.place)"
            :error-message="errors.place"
          />
          <q-input
            v-model="form.address"
            :label="t('plan.address')"
            outlined
            stack-label
            :error="Boolean(errors.address)"
            :error-message="errors.address"
          />

          <div class="row q-col-gutter-md">
            <div class="col-12 col-sm-6">
              <q-input
                v-model.number="form.lat"
                type="number"
                step="any"
                :label="t('plan.lat')"
                outlined
                stack-label
                clearable
                :error="Boolean(errors.lat)"
                :error-message="errors.lat"
              />
            </div>
            <div class="col-12 col-sm-6">
              <q-input
                v-model.number="form.lng"
                type="number"
                step="any"
                :label="t('plan.lng')"
                outlined
                stack-label
                clearable
                :error="Boolean(errors.lng)"
                :error-message="errors.lng"
              />
            </div>
          </div>

          <q-expansion-item v-model="mapOpen" icon="mdi-map-search-outline" :label="t('plan.pickOnMap')">
            <CoordinatePicker v-if="mapOpen" v-model="coords" />
          </q-expansion-item>

          <div class="row items-center q-col-gutter-md">
            <div class="col-12 col-sm">
              <div class="text-caption text-grey-7">{{ t('plan.coordinates') }}</div>
              <div class="text-body2">{{ coordinateText }}</div>
            </div>
            <div v-if="hasCoordinates" class="col-12 col-sm-auto">
              <q-btn
                flat
                no-caps
                color="primary"
                icon="mdi-map-marker-off-outline"
                :label="t('plan.clearCoords')"
                @click="clearCoords"
              />
            </div>
          </div>

          <q-file
            v-model="imageFile"
            :label="t('plan.imagePick')"
            outlined
            stack-label
            clearable
            :accept="ATTACHMENT_ACCEPT.image"
            :error="Boolean(imageError)"
            :error-message="imageError ? t(imageError) : ''"
            data-testid="admin-event-image"
            @update:model-value="onImagePicked"
          >
            <template #prepend>
              <q-icon name="mdi-image-plus" />
            </template>
          </q-file>
          <ImagePreview v-if="imagePreviewUrl" :src="imagePreviewUrl" :alt="form.title" :height="140" />
          <q-btn
            v-if="props.event?.image"
            flat
            no-caps
            class="self-start"
            :icon="removeImage ? 'mdi-undo' : 'mdi-image-remove'"
            :label="removeImage ? t('plan.imageKeep') : t('plan.removeImage')"
            style="min-height: 44px"
            data-testid="admin-event-image-remove"
            @click="toggleRemoveImage"
          />

          <q-input
            v-model="form.description"
            type="textarea"
            :label="t('plan.description')"
            outlined
            stack-label
          />
          <q-input
            v-model="form.tips"
            type="textarea"
            :label="t('plan.tips')"
            hint="Jedno wskazanie na wiersz"
            outlined
            stack-label
          />
          <q-select
            v-model="form.groups"
            :options="groupOptions"
            multiple
            emit-value
            map-options
            :label="t('plan.groups')"
            :hint="t('plan.groupsHint')"
            outlined
            stack-label
            :error="Boolean(errors.groups)"
            :error-message="errors.groups"
            data-testid="event-form-groups"
          />

          <PersonSelect
            v-model="contactPersonId"
            :pilgrimage-id="props.pilgrimageId"
            :label="t('people.select')"
            @picked="onPersonPicked"
          />
          <div class="text-caption text-grey-7">{{ t('plan.peopleHint') }}</div>

          <q-input v-model="form.contactName" :label="t('people.name')" outlined stack-label />
          <div class="row q-col-gutter-md">
            <div class="col-12 col-sm-6">
              <q-input v-model="form.contactRole" :label="t('people.role')" outlined stack-label />
            </div>
            <div class="col-12 col-sm-6">
              <q-input
                v-model="form.contactPhone"
                type="tel"
                inputmode="tel"
                autocomplete="tel"
                :label="t('pilgrimages.contactPhone')"
                outlined
                stack-label
              />
            </div>
          </div>
        </q-form>
      </q-card-section>

      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="close" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
