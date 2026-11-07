<script setup lang="ts">
/**
 * Wspólny dialog importu CSV (separator `;`, jak polski Excel i nasz eksport).
 * Przebieg: QFile → parse → dry-run (wszystkie wiersze ze statusem) →
 * Pobranie wzoru / Import (tylko poprawne) → raport liczb. Plik NIGDY nie
 * opuszcza pamięci przeglądarki (RODO). QDialog teleportuje do body.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { downloadTemplate, parseCsv } from '@/utils/csvImport'

export interface ImportColumn {
  key: string
  label: string
  required: boolean
  /** Podpowiedź formatu (np. „e-mail", „RRRR-MM-DD") — pokazywana w popupie. */
  format?: string
}

const props = defineProps<{
  modelValue: boolean
  title: string
  templateFilename: string
  columns: ImportColumn[]
  exampleRow: string[]
  validateRow: (row: Record<string, string>) => string | null
  importRow: (row: Record<string, string>) => Promise<{ ok: boolean; error?: string }>
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'imported', count: number): void
}>()

const { t } = useI18n()

interface DryRow {
  values: Record<string, string>
  cells: string[]
  error: string | null
}

const picked = ref<File | null>(null)
const dryRows = ref<DryRow[]>([])
const result = ref<{ ok: number; skipped: number } | null>(null)
const busy = ref(false)

const validCount = computed(() => dryRows.value.filter((row) => !row.error).length)

const reset = (): void => {
  picked.value = null
  dryRows.value = []
  result.value = null
  busy.value = false
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) reset()
  },
)

const close = (): void => emit('update:modelValue', false)

const onFile = async (file: File | File[] | null): Promise<void> => {
  const single = Array.isArray(file) ? (file[0] ?? null) : file
  picked.value = single
  dryRows.value = []
  result.value = null
  if (!single) return
  const rows = parseCsv(await single.text())
  // Pierwszy wiersz to nagłówek — dane mapujemy POZYCYJNIE wg kolumn.
  const data = rows.slice(1)
  dryRows.value = data.map((cells) => {
    const values: Record<string, string> = {}
    props.columns.forEach((column, index) => {
      values[column.key] = cells[index] ?? ''
    })
    return { values, cells, error: props.validateRow(values) }
  })
}

const onTemplate = async (): Promise<void> => {
  await downloadTemplate(
    props.templateFilename,
    props.columns.map((column) => column.label),
    props.exampleRow,
  )
}

const onConfirm = async (): Promise<void> => {
  const valid = dryRows.value.filter((row) => !row.error)
  if (valid.length === 0 || busy.value) return
  busy.value = true
  try {
    let ok = 0
    for (const row of valid) {
      try {
        const outcome = await props.importRow(row.values)
        if (outcome.ok) ok += 1
      } catch {
        // Błąd traktujemy jak pominięcie — raport na końcu.
      }
    }
    result.value = { ok, skipped: valid.length - ok }
    emit('imported', ok)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="modelValue" data-testid="import-dialog" @update:model-value="close">
    <q-card style="min-width: min(560px, 94vw)">
      <q-card-section>
        <div class="text-h6">{{ title }}</div>
      </q-card-section>
      <q-card-section class="q-gutter-sm">
        <q-file
          :model-value="picked"
          accept=".csv"
          max-file-size="5242880"
          :label="t('import.pickFile')"
          outlined
          dense
          clearable
          data-testid="import-file"
          @update:model-value="onFile"
        />
        <div class="text-body2 text-grey-7">{{ t('import.templateHint') }}</div>
        <q-btn
          flat
          no-caps
          color="primary"
          icon="mdi-download"
          :label="t('import.downloadTemplate')"
          data-testid="import-template"
          @click="onTemplate"
        />
      </q-card-section>
      <q-card-section v-if="dryRows.length > 0" data-testid="import-dryrun">
        <q-markup-table flat bordered dense>
          <thead>
            <tr>
              <th class="text-left">{{ t('import.row') }}</th>
              <th v-for="column in columns" :key="column.key" class="text-left">
                {{ column.label }}
                <div v-if="column.format" class="text-caption text-grey-7">{{ column.format }}</div>
              </th>
              <th class="text-left">Status</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, index) in dryRows" :key="index" :data-testid="`import-row-${index + 1}`">
              <td>{{ index + 1 }}</td>
              <td v-for="column in columns" :key="column.key">{{ row.values[column.key] }}</td>
              <td>{{ row.error ?? 'OK' }}</td>
            </tr>
          </tbody>
        </q-markup-table>
      </q-card-section>
      <q-card-section v-if="result" data-testid="import-result">
        {{ t('import.resultOk', { count: result.ok }) }}
        {{ t('import.resultSkipped', { count: result.skipped }) }}
      </q-card-section>
      <q-card-actions align="right">
        <q-btn flat no-caps :label="t('common.close')" data-testid="import-close" @click="close" />
        <q-btn
          unelevated
          no-caps
          color="primary"
          :label="t('import.confirm')"
          :loading="busy"
          :disable="validCount === 0"
          data-testid="import-confirm"
          @click="onConfirm"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
