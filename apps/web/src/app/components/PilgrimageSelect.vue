<script setup lang="ts">
/**
 * Wybór aktywnej pielgrzymki w nagłówku (P-09).
 *
 * Ładowany leniwie, żeby QSelect (i QMenu/QField) nie był w krytycznej
 * ścieżce startu - wybór pielgrzymki nie jest potrzebny do pierwszego renderu.
 */
import { useI18n } from 'vue-i18n'
import { usePilgrimageStore } from '@/stores/pilgrimage'

const { t } = useI18n()
const pilgrimage = usePilgrimageStore()
</script>

<template>
  <q-select
    :model-value="pilgrimage.activeId"
    :options="pilgrimage.pilgrimages.map((item) => ({ label: item.name, value: item.id }))"
    emit-value
    map-options
    dense
    borderless
    :aria-label="t('pilgrimage.choose')"
    style="max-width: 180px"
    @update:model-value="(id) => pilgrimage.select(String(id))"
  />
</template>
