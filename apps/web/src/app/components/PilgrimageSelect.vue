<script setup lang="ts">
/**
 * Wybór aktywnej pielgrzymki w szufladzie (P-09).
 *
 * Ładowany leniwie, żeby QSelect (i QMenu/QField) nie był w krytycznej
 * ścieżce startu — wybór pielgrzymki nie jest potrzebny do pierwszego renderu.
 * Ten sam wzorzec co pasek kontekstu w panelu organizatora.
 */
import { useI18n } from 'vue-i18n'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
</script>

<template>
  <div
    v-if="session.isAuthenticated && pilgrimage.pilgrimages.length"
    class="q-pa-md"
    data-testid="web-pilgrimage-context"
  >
    <span class="text-caption text-grey-7">{{ t('pilgrimage.label') }}</span>
    <p class="text-body2 text-weight-medium q-mt-xs q-mb-none" data-testid="pilgrimage-active-name">
      {{ pilgrimage.active?.name }}
    </p>
    <q-select
      :model-value="pilgrimage.activeId"
      name="pilgrimage"
      :options="pilgrimage.pilgrimages.map((item) => ({ label: item.name, value: item.id }))"
      emit-value
      map-options
      outlined
      :aria-label="t('pilgrimage.choose')"
      class="q-mt-sm"
      @update:model-value="(id) => pilgrimage.select(String(id))"
    />
  </div>
</template>
