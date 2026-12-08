<script setup lang="ts">
/**
 * Organizacja pokoju czatu per użytkownik (ADR-0055): własny folder (np. „Grupa X”)
 * oraz oznaczenie kolorystyczne z palety tokenów CSS.
 */
import type { ChatRoomColor } from '@ordynariat/shared'
import { CHAT_ROOM_COLORS } from '@ordynariat/shared'
import { QBtn, QCard, QCardActions, QCardSection, QChip, QDialog, QIcon, QInput, QSeparator } from 'quasar'
import { ref, watch } from 'vue'

const COLOR_LABELS: Record<ChatRoomColor, string> = {
  teal: 'Morski',
  green: 'Zielony',
  amber: 'Bursztynowy',
  blue: 'Niebieski',
  purple: 'Fioletowy',
  rose: 'Różowy',
  slate: 'Łupkowy',
}

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    roomName: string
    initialFolder?: string
    initialColor?: ChatRoomColor | ''
    existingFolders?: string[]
  }>(),
  { initialFolder: '', initialColor: '', existingFolders: () => [] },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'save', payload: { folder: string; color: ChatRoomColor | '' }): void
}>()

const folder = ref('')
const color = ref<ChatRoomColor | ''>('')

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      folder.value = props.initialFolder || ''
      color.value = props.initialColor || ''
    }
  },
)

const save = (): void => {
  emit('save', { folder: folder.value.trim().slice(0, 60), color: color.value })
  emit('update:modelValue', false)
}
</script>

<template>
  <QDialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', Boolean(v))">
    <QCard style="width: min(94vw, 420px); border-radius: 16px" data-testid="chat-room-prefs-dialog">
      <QCardSection class="row items-center q-pb-xs">
        <div class="col" style="min-width: 0">
          <div class="text-subtitle1 text-weight-bold">Folder i kolor czatu</div>
          <div class="text-body2 chat-muted-text ellipsis">{{ roomName }}</div>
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

      <QCardSection class="q-gutter-md">
        <div>
          <QInput
            v-model="folder"
            outlined
            clearable
            maxlength="60"
            label="Nazwa folderu (np. Grupa X, Autobus)"
            input-style="font-size:max(16px, var(--fs-md));"
            data-testid="room-prefs-folder-input"
          />
          <div v-if="existingFolders.length" class="row wrap q-gutter-xs q-mt-xs">
            <QChip
              v-for="name in existingFolders"
              :key="name"
              clickable
              :outline="folder.trim() !== name"
              :color="folder.trim() === name ? 'primary' : undefined"
              :text-color="folder.trim() === name ? 'white' : undefined"
              @click="folder = name"
            >
              {{ name }}
            </QChip>
          </div>
        </div>

        <div>
          <div class="text-body2 text-weight-bold q-mb-xs">Kolor oznaczenia czatu</div>
          <div class="row wrap q-gutter-xs">
            <QChip
              clickable
              :outline="color !== ''"
              :color="color === '' ? 'primary' : undefined"
              :text-color="color === '' ? 'white' : undefined"
              data-testid="room-prefs-color-none"
              @click="color = ''"
            >
              Brak koloru
            </QChip>
            <QChip
              v-for="c in CHAT_ROOM_COLORS"
              :key="c"
              clickable
              :outline="color !== c"
              :color="color === c ? 'primary' : undefined"
              :text-color="color === c ? 'white' : undefined"
              :data-testid="`room-prefs-color-${c}`"
              @click="color = c"
            >
              <span class="chat-color-dot q-mr-xs" :class="`chat-color-dot--${c}`" />
              {{ COLOR_LABELS[c] }}
              <QIcon v-if="color === c" name="mdi-check" size="14px" class="q-ml-xs" />
            </QChip>
          </div>
        </div>
      </QCardSection>

      <QCardActions align="right" class="q-gutter-sm q-pa-md">
        <QBtn
          flat
          no-caps
          label="Anuluj"
          data-testid="room-prefs-cancel"
          style="min-height: 44px"
          @click="emit('update:modelValue', false)"
        />
        <QBtn
          color="primary"
          unelevated
          no-caps
          label="Zapisz"
          data-testid="room-prefs-save"
          style="min-height: 44px"
          @click="save"
        />
      </QCardActions>
    </QCard>
  </QDialog>
</template>

<style scoped>
/* Dotyk: każdy chip wyboru folderu/koloru ma min. 44 px wysokości (AGENTS § 14). */
:deep(.q-chip) {
  min-height: 44px;
}
</style>
