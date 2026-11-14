<script setup lang="ts">
/**
 * Dolna nawigacja mobilna - ładowana po pierwszym renderze (P-09).
 * QTab/QRouteTab (z TouchPan) nie jest potrzebny do pierwszego malowania.
 */
import { useI18n } from 'vue-i18n'

const { t } = useI18n()
</script>

<template>
  <q-tabs align="justify" no-caps style="min-height: 48px" data-testid="bottom-nav">
    <q-route-tab
      :to="{ name: 'plan' }"
      icon="mdi-calendar-month"
      :label="t('nav.plan')"
      style="min-height: 44px"
    />
    <q-route-tab
      :to="{ name: 'modlitwy' }"
      icon="mdi-book-open-variant"
      :label="t('nav.prayers')"
      style="min-height: 44px"
    />
    <q-route-tab
      :to="{ name: 'spiewnik' }"
      icon="mdi-music-note"
      :label="t('nav.songbook')"
      style="min-height: 44px"
    />
    <q-route-tab
      :to="{ name: 'mapa' }"
      icon="mdi-map-outline"
      :label="t('nav.map')"
      style="min-height: 44px"
    />
    <q-route-tab
      :to="{ name: 'chat' }"
      icon="mdi-chat-outline"
      :label="t('nav.chat')"
      style="min-height: 44px"
    />
  </q-tabs>
</template>
