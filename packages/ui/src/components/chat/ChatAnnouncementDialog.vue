<script setup lang="ts">
import type { ChatPin, ChatPinExpiryPreset, ChatPinKind } from '@ordynariat/shared'
import { QBtn, QCard, QCardActions, QCardSection, QChip, QDialog, QInput, QSelect } from 'quasar'
import { computed, ref, watch } from 'vue'
import { useChatText } from './useChatText.js'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    mapPoints?: Array<{ id: string; name: string }>
    initialKind?: ChatPinKind
    initialMessageId?: string
    initialBody?: string
    editPin?: ChatPin | null
  }>(),
  {
    mapPoints: () => [],
    initialKind: 'announcement',
    initialMessageId: '',
    initialBody: '',
    editPin: null,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (
    e: 'submit',
    payload: {
      kind: ChatPinKind
      title: string
      body: string
      expiresPreset: ChatPinExpiryPreset
      eventAt?: string
      mapPoint?: string
      message?: string
    },
  ): void
  (
    e: 'update',
    payload: {
      pinId: string
      kind: ChatPinKind
      title: string
      body: string
      expiresPreset: ChatPinExpiryPreset
      eventAt?: string
      mapPoint?: string
    },
  ): void
}>()

const { t } = useChatText()
const kind = ref<ChatPinKind>(props.initialKind)
const title = ref('')
const body = ref(props.initialBody)
const expiresPreset = ref<ChatPinExpiryPreset>('7d')
const eventAt = ref('')
const mapPoint = ref<string>('')

const toLocalDatetimeInput = (iso?: string): string => {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return
    if (props.editPin) {
      kind.value = props.editPin.kind
      title.value = props.editPin.title || ''
      body.value = props.editPin.body || ''
      expiresPreset.value = props.editPin.expiresAt ? '7d' : 'never'
      eventAt.value = toLocalDatetimeInput(props.editPin.eventAt)
      mapPoint.value = props.editPin.mapPoint || ''
      return
    }
    kind.value = props.initialKind
    title.value = ''
    body.value = props.initialBody || ''
    expiresPreset.value = '7d'
    eventAt.value = ''
    mapPoint.value = ''
  },
)

const kindOptions: Array<{ value: ChatPinKind; label: string }> = [
  { value: 'announcement', label: t('chat.pin.kindAnnouncement', 'Ogłoszenie') },
  { value: 'reminder', label: t('chat.pin.kindReminder', 'Przypomnienie') },
  { value: 'pin', label: t('chat.pin.kindPin', 'Przypięcie') },
]

const expiryOptions: Array<{ value: ChatPinExpiryPreset; label: string }> = [
  { value: '24h', label: t('chat.pin.exp24h', '24 godziny') },
  { value: '7d', label: t('chat.pin.exp7d', '7 dni') },
  { value: '30d', label: t('chat.pin.exp30d', '30 dni') },
  { value: 'never', label: t('chat.pin.expNever', 'Bezterminowo') },
]

const mapPointOptions = computed(() => [
  { value: '', label: t('chat.pin.noMapPoint', 'Brak powiązania z mapą') },
  ...props.mapPoints.map((mp) => ({ value: mp.id, label: mp.name })),
])

const isEditing = computed(() => Boolean(props.editPin))
const canSubmit = computed(() => body.value.trim().length > 0)

const submit = () => {
  if (!canSubmit.value) return
  if (props.editPin) {
    emit('update', {
      pinId: props.editPin.id,
      kind: kind.value,
      title: title.value.trim(),
      body: body.value.trim(),
      expiresPreset: expiresPreset.value,
      eventAt: eventAt.value ? new Date(eventAt.value).toISOString() : undefined,
      mapPoint: mapPoint.value || undefined,
    })
  } else {
    emit('submit', {
      kind: kind.value,
      title: title.value.trim(),
      body: body.value.trim(),
      expiresPreset: expiresPreset.value,
      eventAt: eventAt.value ? new Date(eventAt.value).toISOString() : undefined,
      mapPoint: mapPoint.value || undefined,
      message: props.initialMessageId || undefined,
    })
  }
  emit('update:modelValue', false)
}
</script>

<template>
  <QDialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', Boolean(v))">
    <QCard style="min-width: 320px; max-width: 94vw; width: 440px; border-radius: 16px">
      <QCardSection class="text-subtitle1 text-weight-bold q-pb-xs">
        {{
          isEditing
            ? t('chat.pin.editTitle', 'Edytuj przypięcie')
            : t('chat.pin.dialogTitle', 'Nowe ogłoszenie lub przypomnienie')
        }}
      </QCardSection>

      <QCardSection class="q-gutter-sm">
        <div class="row wrap q-gutter-xs">
          <QChip
            v-for="opt in kindOptions"
            :key="opt.value"
            clickable
            :outline="kind !== opt.value"
            :color="kind === opt.value ? 'primary' : undefined"
            :text-color="kind === opt.value ? 'white' : undefined"
            @click="kind = opt.value"
          >
            {{ opt.label }}
          </QChip>
        </div>

        <QInput
          v-model="title"
          outlined
          dense
          :label="t('chat.pin.titleLabel', 'Tytuł (opcjonalnie)')"
          input-style="font-size:max(16px, var(--fs-md));"
        />

        <QInput
          v-model="body"
          outlined
          type="textarea"
          autogrow
          :label="t('chat.pin.bodyLabel', 'Treść wiadomości')"
          input-style="font-size:max(16px, var(--fs-md));"
          data-testid="chat-pin-body-input"
        />

        <div class="text-caption q-pt-xs">
          {{ t('chat.pin.expiresLabel', 'Czas ważności') }}
        </div>
        <div class="row wrap q-gutter-xs">
          <QChip
            v-for="opt in expiryOptions"
            :key="opt.value"
            clickable
            dense
            :outline="expiresPreset !== opt.value"
            :color="expiresPreset === opt.value ? 'primary' : undefined"
            :text-color="expiresPreset === opt.value ? 'white' : undefined"
            @click="expiresPreset = opt.value"
          >
            {{ opt.label }}
          </QChip>
        </div>

        <QInput
          v-if="kind === 'reminder'"
          v-model="eventAt"
          outlined
          dense
          type="datetime-local"
          :label="t('chat.pin.eventAtLabel', 'Data przypomnienia (.ics)')"
        />

        <QSelect
          v-if="mapPoints.length"
          v-model="mapPoint"
          :options="mapPointOptions"
          emit-value
          map-options
          outlined
          dense
          :label="t('chat.pin.mapPointLabel', 'Punkt na mapie (opcjonalnie)')"
        />
      </QCardSection>

      <QCardActions align="right">
        <QBtn
          flat
          no-caps
          :label="t('common.cancel', 'Anuluj')"
          style="min-height: 44px"
          @click="emit('update:modelValue', false)"
        />
        <QBtn
          color="primary"
          no-caps
          :disable="!canSubmit"
          :label="isEditing ? t('common.save', 'Zapisz zmiany') : t('chat.pin.publish', 'Opublikuj')"
          data-testid="chat-pin-submit"
          style="min-height: 44px"
          @click="submit"
        />
      </QCardActions>
    </QCard>
  </QDialog>
</template>
