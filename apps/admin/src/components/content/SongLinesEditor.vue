<script setup lang="ts">
/**
 * Edytor wierszy pieśni - v-model na tablicy `{ text, chords }` (E3-08).
 * Przyciski dodaj/usuń/przesuń; podgląd tekstu z akordami obok na szerokim ekranie.
 */
import { useI18n } from 'vue-i18n'
import type { SongLine } from '@ordynariat/shared'

const { t } = useI18n()

/** Wiersze pieśni - edytowane w miejscu przez v-model. */
const lines = defineModel<SongLine[]>({ required: true })

/** Numer wiersza z błędem akordu (1-based) - podświetlenie pola akordów. */
defineProps<{ errorLines?: readonly number[] }>()

/** Nowy pusty wiersz na końcu listy. */
const addLine = (): void => {
  lines.value = [...lines.value, { text: '', chords: '' }]
}

/** Usunięcie wiersza - lista nigdy nie jest pusta (zostaje jeden pusty). */
const removeLine = (index: number): void => {
  const next = lines.value.filter((_, i) => i !== index)
  lines.value = next.length > 0 ? next : [{ text: '', chords: '' }]
}

/** Przesunięcie wiersza o jedno miejsce w górę/dół. */
const moveLine = (index: number, direction: -1 | 1): void => {
  const target = index + direction
  if (target < 0 || target >= lines.value.length) return
  const next = [...lines.value]
  const moved = next[index] as SongLine
  next[index] = next[target] as SongLine
  next[target] = moved
  lines.value = next
}

/** Aktualizacja jednego pola wiersza bez mutacji oryginału. */
const updateLine = (index: number, patch: Partial<SongLine>): void => {
  lines.value = lines.value.map((line, i) => (i === index ? { ...line, ...patch } : line))
}

const hasError = (errorLines: readonly number[] | undefined, index: number): boolean =>
  errorLines?.includes(index + 1) ?? false
</script>

<template>
  <div>
    <div
      v-for="(line, index) in lines"
      :key="index"
      class="row q-col-gutter-sm q-mb-sm items-start"
      :data-testid="`admin-song-line-${index + 1}`"
    >
      <div class="col-12 col-md-6">
        <q-input
          :model-value="line.text"
          :label="`${t('songs.lineText')} ${index + 1}`"
          outlined
          dense
          @update:model-value="(v) => updateLine(index, { text: String(v ?? '') })"
        />
      </div>
      <div class="col-12 col-md-6">
        <q-input
          :model-value="line.chords"
          :label="t('songs.lineChords')"
          outlined
          dense
          :error="hasError(errorLines, index)"
          :error-message="hasError(errorLines, index) ? t('validation.chord') : ''"
          @update:model-value="(v) => updateLine(index, { chords: String(v ?? '') })"
        />
      </div>
      <div class="col-12 row q-gutter-xs">
        <q-btn
          flat
          dense
          no-caps
          size="sm"
          color="primary"
          icon="mdi-arrow-up"
          :disable="index === 0"
          :aria-label="t('common.back')"
          @click="moveLine(index, -1)"
        />
        <q-btn
          flat
          dense
          no-caps
          size="sm"
          color="primary"
          icon="mdi-arrow-down"
          :disable="index === lines.length - 1"
          :aria-label="t('common.open')"
          @click="moveLine(index, 1)"
        />
        <q-btn
          flat
          dense
          no-caps
          size="sm"
          color="negative"
          icon="mdi-delete"
          :aria-label="t('songs.removeLine')"
          @click="removeLine(index)"
        />
      </div>
    </div>
    <q-btn
      outline
      dense
      no-caps
      color="primary"
      icon="mdi-plus"
      :label="t('songs.addLine')"
      @click="addLine"
    />
    <!-- Podgląd tylko na szerokim ekranie - obok edycji, bez własnego CSS. -->
    <div class="q-mt-md gt-sm">
      <div class="text-caption text-grey-7">{{ t('songs.preview') }}</div>
      <q-list dense bordered>
        <q-item v-for="(line, index) in lines" :key="index">
          <q-item-section>
            <q-item-label>{{ line.text || '…' }}</q-item-label>
            <q-item-label caption>{{ line.chords }}</q-item-label>
          </q-item-section>
        </q-item>
      </q-list>
    </div>
  </div>
</template>
