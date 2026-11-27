<script setup lang="ts">
/**
 * Mobilny selektor sortowania dla trybu kart (`grid`) tabel panelu organizatora.
 * Pozwala na telefonie wybrać dokładnie te same kolumny i kierunki (`rosnąco`/`malejąco`),
 * co klikanie nagłówków na desktopie.
 */
import { computed } from 'vue'
import { QSelect } from 'quasar'

export interface SortableColumnOption {
  name: string
  label: string
  sortable?: boolean
}

const props = withDefaults(
  defineProps<{
    columns: ReadonlyArray<SortableColumnOption>
    sortBy?: string | null
    descending?: boolean
  }>(),
  { sortBy: null, descending: false },
)

const emit = defineEmits<{
  (e: 'change', payload: { sortBy: string; descending: boolean }): void
}>()

const options = computed(() =>
  props.columns
    .filter((col) => col.sortable === true)
    .flatMap((col) => [
      { label: `${col.label} (rosnąco)`, value: `${col.name}:asc` },
      { label: `${col.label} (malejąco)`, value: `${col.name}:desc` },
    ]),
)

const currentValue = computed(() => {
  if (!props.sortBy) return null
  return `${props.sortBy}:${props.descending ? 'desc' : 'asc'}`
})

const onSelect = (value: string | null): void => {
  if (!value) return
  const sep = value.lastIndexOf(':')
  if (sep <= 0) return
  const sortBy = value.slice(0, sep)
  const dir = value.slice(sep + 1)
  emit('change', { sortBy, descending: dir === 'desc' })
}
</script>

<template>
  <QSelect
    v-if="options.length"
    :model-value="currentValue"
    :options="options"
    emit-value
    map-options
    outlined
    dense
    label="Sortuj według"
    class="admin-mobile-sort"
    data-testid="admin-mobile-sort"
    style="min-height: 44px; min-width: 210px"
    @update:model-value="onSelect"
  />
</template>
