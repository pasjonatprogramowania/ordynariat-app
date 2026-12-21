<script setup lang="ts">
/**
 * Dolna nawigacja mobilna - ładowana po pierwszym renderze (P-09).
 * Zakładki pochodzą z przypięć w Ustawieniach (issue #365), a nie z listy na sztywno.
 * QTab/QRouteTab (z TouchPan) nie jest potrzebny do pierwszego malowania.
 */
import { motion } from 'motion-v'
import { motionTransition } from '@ordynariat/ui/motion'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { NAV_TABS } from '@/app/navTabs'
import { chatUnreadTotal } from '@/stores/chatUnread'
import { usePinnedTabsStore } from '@/stores/pinnedTabs'

const { t } = useI18n()
const route = useRoute()
const pinned = usePinnedTabsStore()

/** Zakładka podświetlona dla bieżącej trasy; poza paskiem nie ma aktywnej. */
const activeTab = computed(() => {
  const name = typeof route.name === 'string' ? route.name : ''
  return NAV_TABS.find((tab) => tab.id === name || tab.activeRoutes?.includes(name))?.id ?? ''
})

/** Liczba nieprzeczytanych wiadomości - plomba przy ikonie czatu. */
const unread = computed(() => chatUnreadTotal.value)
const badge = computed(() => (unread.value > 99 ? '99+' : String(unread.value)))

/** Etykieta dla czytników ekranu; przy czacie z licznikiem. */
const ariaLabel = (id: string, label: string): string =>
  id === 'chat' && unread.value > 0 ? `${label}: ${unread.value}` : label
</script>

<template>
  <q-tabs
    v-if="pinned.barTabs.length > 0"
    :model-value="activeTab"
    align="justify"
    no-caps
    class="bottom-nav"
    style="min-height: 48px"
    data-testid="bottom-nav"
  >
    <q-route-tab
      v-for="tab in pinned.barTabs"
      :key="tab.id"
      :name="tab.id"
      :to="{ name: tab.id }"
      :icon="tab.icon"
      :label="t(tab.titleKey)"
      :aria-label="ariaLabel(tab.id, t(tab.titleKey))"
      style="min-height: 48px"
      :data-testid="`bottom-nav-${tab.id}`"
    >
      <motion.span
        v-if="tab.id === activeTab"
        layout
        layout-id="bottom-nav-active-indicator"
        class="bottom-nav__indicator"
        :transition="motionTransition"
        aria-hidden="true"
      />
      <q-badge
        v-if="tab.id === 'chat' && unread > 0"
        color="negative"
        floating
        rounded
        :label="badge"
        data-testid="bottom-nav-chat-badge"
        style="top: 2px; right: 4px"
      />
    </q-route-tab>
  </q-tabs>
</template>

<style scoped>
/*
 * Minimum 64 px na zakładkę (ADR-0075): pięć rozciąga się na 360 px bez przewijania. Sześć
 * zakładek przewija się poniżej 383 px (6 × 64 = 384; Quasar przewija przy przekroczeniu o
 * więcej niż 1 px), siedem poniżej 447 px (7 × 64 = 448). Przy 360 px początek szóstej
 * zakładki jest widoczny przy krawędzi, więc widać, że są kolejne.
 * Domyślny padding Quasara ucinał "Czat".
 */
.bottom-nav :deep(.q-tab) {
  position: relative;
  flex: 1 1 0;
  min-width: 64px;
  padding-inline: 2px;
}
/* Wskaźnik aktywnej zakładki przesuwa się między zakładkami przez layoutId (ADR-0113). */
.bottom-nav__indicator {
  position: absolute;
  right: 16px;
  bottom: 0;
  left: 16px;
  height: 2px;
  border-radius: 2px;
  background: currentColor;
}
.bottom-nav :deep(.q-tab__content) {
  min-width: 0;
  padding-inline: 4px;
}
.bottom-nav :deep(.q-tab__label) {
  /* Stały rozmiar jak na master (13 px): skala czcionki użytkownika ucinałaby etykiety w 360 px. Wyjątek w design-type-scale.test.mjs. */
  font-size: 13px;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.2;
}
</style>
