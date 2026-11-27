<script setup lang="ts">
/**
 * Zarządzanie przypiętymi wiadomościami, ogłoszeniami i przypomnieniami w pokoju (ADR-0055).
 * Pokazuje zarówno aktywne, jak i wygasłe wpisy; pozwala przeskoczyć do wiadomości,
 * edytować treść/ważność oraz odpiąć/usunąć wpis po potwierdzeniu.
 */
import type { ChatPin } from '@ordynariat/shared'
import { QBadge, QBtn, QCard, QCardActions, QCardSection, QDialog, QIcon, QSeparator } from 'quasar'
import { computed, ref } from 'vue'
import { isPinActive, parseChatDate } from '../../utils/chat.js'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    pins: ChatPin[]
    canManage?: (pin: ChatPin) => boolean
    canCreate?: boolean
  }>(),
  { canManage: () => false, canCreate: false },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'create'): void
  (e: 'edit', pin: ChatPin): void
  (e: 'delete', pinId: string): void
  (e: 'jumpToMessage', messageId: string): void
}>()

const deleteTarget = ref<ChatPin | null>(null)

const sortedPins = computed(() =>
  [...props.pins].sort((a, b) => Number(isPinActive(b)) - Number(isPinActive(a))),
)

const kindLabel = (kind: ChatPin['kind']): string => {
  if (kind === 'announcement') return 'Ogłoszenie'
  if (kind === 'reminder') return 'Przypomnienie'
  return 'Przypięcie'
}

const formatExpiry = (iso?: string): string => {
  if (!iso) return 'Bezterminowo'
  const d = parseChatDate(iso)
  return d
    ? d.toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : iso
}

const confirmDelete = (): void => {
  if (!deleteTarget.value) return
  emit('delete', deleteTarget.value.id)
  deleteTarget.value = null
}
</script>

<template>
  <QDialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', Boolean(v))">
    <QCard
      style="width: min(94vw, 520px); max-height: 88vh; border-radius: 16px"
      data-testid="chat-pins-manage-dialog"
    >
      <QCardSection class="row items-center q-pb-xs">
        <div class="row items-center q-gutter-x-xs col">
          <QIcon name="mdi-pin" size="20px" />
          <span class="text-subtitle1 text-weight-bold">Zarządzaj przypiętymi ({{ pins.length }})</span>
        </div>
        <QBtn
          flat
          round
          icon="mdi-close"
          aria-label="Zamknij"
          style="min-width: 44px; min-height: 44px"
          @click="emit('update:modelValue', false)"
        />
      </QCardSection>
      <QSeparator />

      <QCardSection class="scroll q-gutter-y-sm" style="max-height: 58vh">
        <div v-if="!sortedPins.length" class="text-body2 chat-muted-text q-py-md text-center">
          Brak przypiętych wiadomości i ogłoszeń w tym pokoju.
        </div>

        <div
          v-for="pin in sortedPins"
          :key="pin.id"
          class="chat-info-pin-card"
          :data-testid="`manage-pin-card-${pin.id}`"
        >
          <div class="row items-center justify-between q-gutter-x-xs">
            <span class="text-weight-bold text-body2 ellipsis col">
              {{ pin.title || kindLabel(pin.kind) }}
            </span>
            <QBadge :color="isPinActive(pin) ? 'positive' : 'grey-7'">
              {{ isPinActive(pin) ? kindLabel(pin.kind) : 'Wygasłe' }}
            </QBadge>
          </div>
          <div class="text-body2 q-mt-xs">{{ pin.body }}</div>
          <div class="text-body2 chat-muted-text q-mt-xs">
            {{ pin.authorName }} · {{ formatExpiry(pin.expiresAt) }}
          </div>
          <div class="row items-center wrap q-gutter-xs q-mt-sm">
            <QBtn
              v-if="pin.message"
              flat
              no-caps
              color="primary"
              icon="mdi-arrow-right"
              label="Zobacz w czacie"
              style="min-height: 44px"
              @click="
                () => {
                  emit('jumpToMessage', pin.message!)
                  emit('update:modelValue', false)
                }
              "
            />
            <QBtn
              v-if="canManage(pin)"
              flat
              no-caps
              color="primary"
              icon="mdi-pencil"
              label="Edytuj"
              :data-testid="`pin-edit-${pin.id}`"
              style="min-height: 44px"
              @click="emit('edit', pin)"
            />
            <QBtn
              v-if="canManage(pin)"
              flat
              no-caps
              color="negative"
              icon="mdi-delete"
              label="Usuń"
              :data-testid="`pin-delete-${pin.id}`"
              style="min-height: 44px"
              @click="deleteTarget = pin"
            />
          </div>
        </div>
      </QCardSection>

      <QSeparator />
      <QCardActions align="between" class="q-pa-md q-gutter-sm">
        <QBtn
          v-if="canCreate"
          color="primary"
          unelevated
          no-caps
          icon="mdi-plus"
          label="Dodaj przypięcie"
          data-testid="pins-manage-add"
          style="min-height: 44px"
          @click="emit('create')"
        />
        <QBtn
          flat
          no-caps
          label="Zamknij"
          class="q-ml-auto"
          style="min-height: 44px"
          @click="emit('update:modelValue', false)"
        />
      </QCardActions>
    </QCard>

    <QDialog
      :model-value="Boolean(deleteTarget)"
      @update:model-value="
        (v) => {
          if (!v) deleteTarget = null
        }
      "
    >
      <QCard style="width: min(92vw, 380px); border-radius: 16px" data-testid="pin-delete-confirm-dialog">
        <QCardSection class="text-subtitle1 text-weight-bold">Usunąć przypięcie?</QCardSection>
        <QCardSection class="text-body2 q-pt-none">
          Wpis „{{ deleteTarget?.title || deleteTarget?.body }}” zostanie trwale odpięty z tego pokoju.
        </QCardSection>
        <QCardActions align="right" class="q-pa-md q-gutter-sm">
          <QBtn flat no-caps label="Anuluj" style="min-height: 44px" @click="deleteTarget = null" />
          <QBtn
            color="negative"
            unelevated
            no-caps
            label="Usuń"
            data-testid="pin-delete-confirm-btn"
            style="min-height: 44px"
            @click="confirmDelete"
          />
        </QCardActions>
      </QCard>
    </QDialog>
  </QDialog>
</template>
