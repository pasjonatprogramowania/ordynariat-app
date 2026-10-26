<script setup lang="ts">
/**
 * Dolna nawigacja mobilna - ładowana po pierwszym renderze (P-09).
 * QTab/QRouteTab (z TouchPan) nie jest potrzebny do pierwszego malowania.
 */
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<template>
  <q-tabs align="justify" dense no-caps data-testid="bottom-nav">
    <q-route-tab :to="{ name: 'plan' }" icon="mdi-calendar-month" :label="t('nav.plan')" />
    <q-route-tab :to="{ name: 'modlitwy' }" icon="mdi-book-open-variant" :label="t('nav.prayers')" />
    <q-route-tab :to="{ name: 'spiewnik' }" icon="mdi-music-note" :label="t('nav.songbook')" />
    <q-route-tab :to="{ name: 'mapa' }" icon="mdi-map-outline" :label="t('nav.map')" />
  </q-tabs>
</template>
