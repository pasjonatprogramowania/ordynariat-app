<script setup lang="ts">
/**
 * Tworzenie sprawdzenia obecności (Z-24) — tylko admin/opiekun.
 * Data domyślnie ustawia się na dzisiejszą, a użytkownik wybiera lub
 * zatwierdza godzinę zakończenia przez picker Quasara (QTime) z jawnymi
 * przyciskami „Anuluj” i „Zatwierdź”.
 */
import type { ChatDirectoryEntry } from '@ordynariat/shared'
import {
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QDate,
  QDialog,
  QIcon,
  QInput,
  QPopupProxy,
  QSeparator,
  QTime,
} from 'quasar'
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

const pad2 = (n: number): string => String(n).padStart(2, '0')
const toLocalDate = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
const toLocalTime = (d: Date): string => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`

const defaultDeadline = (): { date: string; time: string } => {
  const future = new Date(Date.now() + 30 * 60_000)
  const mins = Math.ceil(future.getMinutes() / 5) * 5
  future.setMinutes(mins, 0, 0)
  return { date: toLocalDate(future), time: toLocalTime(future) }
}

const title = ref('')
const dateStr = ref(toLocalDate(new Date()))
const timeStr = ref(defaultDeadline().time)
const draftTime = ref(timeStr.value)
const timePickerOpen = ref(false)
const datePopupOpen = ref(false)
const selected = ref<string[]>([])

const people = computed(() => props.directoryItems.filter((entry) => entry.userId !== props.currentUserId))

const reset = (): void => {
  const def = defaultDeadline()
  title.value = ''
  dateStr.value = def.date
  timeStr.value = def.time
  draftTime.value = def.time
  selected.value = people.value.map((p) => p.userId)
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) reset()
  },
)

const openTimePicker = (): void => {
  draftTime.value = timeStr.value || defaultDeadline().time
  timePickerOpen.value = true
}

const confirmTimePicker = (): void => {
  if (/^\d{2}:\d{2}$/.test(draftTime.value)) {
    timeStr.value = draftTime.value
  }
  timePickerOpen.value = false
}

const deadlineDate = computed(() => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr.value) || !/^\d{2}:\d{2}$/.test(timeStr.value)) return null
  const parsed = new Date(`${dateStr.value}T${timeStr.value}:00`)
  return Number.isNaN(parsed.getTime()) ? null : parsed
})

const isPastDeadline = computed(() => {
  if (!deadlineDate.value) return true
  return deadlineDate.value.getTime() <= Date.now()
})

const allSelected = computed(
  () => people.value.length > 0 && people.value.every((p) => selected.value.includes(p.userId)),
)

const toggleAll = (): void => {
  selected.value = allSelected.value ? [] : people.value.map((p) => p.userId)
}

const canSubmit = computed(
  () =>
    title.value.trim().length > 0 &&
    Boolean(deadlineDate.value) &&
    !isPastDeadline.value &&
    selected.value.length > 0,
)

const submit = (): void => {
  if (!canSubmit.value || !deadlineDate.value) return
  emit('create', {
    title: title.value.trim(),
    deadline: deadlineDate.value.toISOString(),
    userIds: [...selected.value],
  })
}
</script>

<template>
  <QDialog :model-value="modelValue" @update:model-value="(v) => emit('update:modelValue', v)">
    <QCard class="chat-attendance-dialog">
      <QCardSection class="q-pb-xs">
        <div class="text-subtitle1 text-weight-bold">Sprawdź obecność</div>
        <div class="text-body2 chat-muted-text">
          Data ustawiana jest automatycznie na dziś ({{ dateStr }}). Wybierz godzinę zakończenia i osoby.
        </div>
      </QCardSection>
      <QSeparator />
      <QCardSection class="q-gutter-sm">
        <QInput
          v-model="title"
          outlined
          label="Tytuł (np. Zbiórka przy autobusie)"
          input-style="font-size:max(16px, var(--fs-md));"
          data-testid="attendance-title-input"
        />

        <div class="row q-col-gutter-sm items-center">
          <div class="col-6">
            <QInput
              :model-value="dateStr"
              outlined
              readonly
              label="Data (dziś)"
              input-style="font-size:max(16px, var(--fs-md));"
              data-testid="attendance-date-input"
            >
              <template #append>
                <QBtn
                  flat
                  round
                  dense
                  icon="mdi-calendar-month"
                  aria-label="Zmień datę"
                  style="min-width: 44px; min-height: 44px"
                >
                  <QPopupProxy v-model="datePopupOpen" transition-show="scale" transition-hide="scale">
                    <QDate v-model="dateStr" mask="YYYY-MM-DD" @update:model-value="datePopupOpen = false" />
                  </QPopupProxy>
                </QBtn>
              </template>
            </QInput>
          </div>
          <div class="col-6">
            <QBtn
              outline
              no-caps
              color="primary"
              class="full-width"
              icon="mdi-clock-outline"
              :label="`Godzina: ${timeStr}`"
              data-testid="attendance-time-btn"
              style="min-height: 44px"
              @click="openTimePicker"
            />
          </div>
        </div>

        <div v-if="isPastDeadline" class="text-body2 text-negative" data-testid="attendance-deadline-error">
          Wybierz godzinę późniejszą niż obecna.
        </div>

        <div class="row items-center justify-between q-mt-sm">
          <div class="text-body2 text-weight-bold">Osoby ({{ selected.length }}/{{ people.length }})</div>
          <QBtn
            v-if="people.length"
            flat
            no-caps
            color="primary"
            :label="allSelected ? 'Odznacz wszystkich' : 'Zaznacz wszystkich'"
            data-testid="attendance-select-all"
            style="min-height: 44px"
            @click="toggleAll"
          />
        </div>

        <div v-if="!people.length" class="text-body2 chat-muted-text" data-testid="attendance-no-people">
          Brak uczestników z kontem w tej grupie — sprawdzenie obecności można utworzyć dopiero po dołączeniu
          ich do grupy.
        </div>
        <div v-else class="column" style="max-height: 36vh; overflow-y: auto">
          <QCheckbox
            v-for="person in people"
            :key="person.userId"
            v-model="selected"
            :val="person.userId"
            :label="`${person.displayName} · ${person.roleLabel}`"
            style="min-height: 44px"
          />
        </div>
      </QCardSection>
      <QCardActions align="right" class="q-gutter-sm">
        <QBtn
          flat
          no-caps
          label="Anuluj"
          style="min-height: 44px"
          @click="emit('update:modelValue', false)"
        />
        <QBtn
          color="primary"
          unelevated
          no-caps
          rounded
          :loading="loading"
          :disable="!canSubmit"
          label="Utwórz"
          data-testid="attendance-create-submit"
          style="min-height: 44px"
          @click="submit"
        />
      </QCardActions>
    </QCard>

    <QDialog v-model="timePickerOpen" data-testid="attendance-time-dialog">
      <QCard style="width: min(92vw, 340px); border-radius: 16px">
        <QCardSection class="row items-center justify-between q-pb-xs">
          <div class="row items-center q-gutter-x-xs text-subtitle1 text-weight-bold">
            <QIcon name="mdi-clock-outline" size="20px" />
            <span>Wybierz godzinę</span>
          </div>
          <span class="text-body2 text-weight-bold">{{ draftTime }}</span>
        </QCardSection>
        <QCardSection class="column items-center q-pt-xs q-pb-xs">
          <QTime v-model="draftTime" format24h flat />
        </QCardSection>
        <QCardActions align="right" class="q-pa-md q-gutter-sm">
          <QBtn
            flat
            no-caps
            label="Anuluj"
            data-testid="attendance-time-cancel"
            style="min-height: 44px"
            @click="timePickerOpen = false"
          />
          <QBtn
            color="primary"
            unelevated
            no-caps
            label="Zatwierdź"
            data-testid="attendance-time-confirm"
            style="min-height: 44px"
            @click="confirmTimePicker"
          />
        </QCardActions>
      </QCard>
    </QDialog>
  </QDialog>
</template>

<style scoped>
.chat-attendance-dialog {
  width: min(94vw, 440px);
}
</style>
