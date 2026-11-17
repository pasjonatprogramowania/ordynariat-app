<script setup lang="ts">
/** Tworzenie sprawdzenia obecności (Z-24) — tylko admin/opiekun. */
import type { ChatDirectoryEntry } from '@ordynariat/shared'
import { QBtn, QCard, QCardActions, QCardSection, QCheckbox, QDialog, QInput, QSeparator } from 'quasar'
import { computed, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    directoryItems?: ChatDirectoryEntry[]
    currentUserId?: string
    loading?: boolean
  }>(),
  { directoryItems: () => [], currentUserId: '', loading: false },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'create', payload: { title: string; deadline: string; userIds: string[] }): void
}>()

const title = ref('')
const deadline = ref('')
const selected = ref<string[]>([])

const people = computed(() => props.directoryItems.filter((entry) => entry.userId !== props.currentUserId))

const reset = (): void => {
  title.value = ''
  deadline.value = ''
  selected.value = []
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) reset()
  },
)

const canSubmit = computed(
  () => title.value.trim().length > 0 && deadline.value.length > 0 && selected.value.length > 0,
)

const submit = (): void => {
  if (!canSubmit.value) return
  emit('create', {
    title: title.value.trim(),
    deadline: new Date(deadline.value).toISOString(),
    userIds: [...selected.value],
  })
}
</script>

<template>
  <QDialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', v)">
    <QCard class="chat-attendance-dialog">
      <QCardSection class="q-pb-xs">
        <div class="text-subtitle1 text-weight-bold">Sprawdź obecność</div>
        <div class="text-caption chat-muted-text">Wybierz osoby i termin potwierdzenia.</div>
      </QCardSection>
      <QSeparator />
      <QCardSection class="q-gutter-sm">
        <QInput
          v-model="title"
          outlined
          dense
          label="Tytuł (np. Zbiórka poranna)"
          input-style="font-size:16px;"
        />
        <QInput
          v-model="deadline"
          outlined
          dense
          type="datetime-local"
          label="Termin"
          input-style="font-size:16px;"
        />
        <div class="text-caption text-weight-bold chat-muted-text q-mt-sm">Osoby ({{ selected.length }})</div>
        <div v-if="!people.length" class="text-caption chat-muted-text" data-testid="attendance-no-people">
          Brak uczestników z kontem w tej grupie — sprawdzenie obecności można utworzyć dopiero po dołączeniu
          ich do grupy.
        </div>
        <div v-else class="column" style="max-height: 40vh; overflow-y: auto">
          <QCheckbox
            v-for="person in people"
            :key="person.userId"
            v-model="selected"
            :val="person.userId"
            :label="`${person.displayName} · ${person.roleLabel}`"
            style="min-height: 40px"
          />
        </div>
      </QCardSection>
      <QCardActions align="right">
        <QBtn flat no-caps label="Anuluj" @click="emit('update:modelValue', false)" />
        <QBtn
          color="primary"
          unelevated
          no-caps
          rounded
          :loading="loading"
          :disable="!canSubmit"
          label="Utwórz"
          data-testid="attendance-create-submit"
          @click="submit"
        />
      </QCardActions>
    </QCard>
  </QDialog>
</template>

<style scoped>
.chat-attendance-dialog {
  width: min(94vw, 420px);
}
</style>
