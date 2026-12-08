<script setup lang="ts">
/**
 * Dolna nawigacja mobilna - ładowana po pierwszym renderze (P-09).
 * QTab/QRouteTab (z TouchPan) nie jest potrzebny do pierwszego malowania.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { chatUnreadTotal } from '@/stores/chatUnread'

const { t } = useI18n()
const route = useRoute()

const activeTab = computed(() => {
  const name = route.name as string | undefined
  if (name === 'plan' || name === 'plan-event') return 'plan'
  if (name === 'modlitwy' || name === 'modlitwa') return 'modlitwy'
  if (name === 'spiewnik' || name === 'utwor') return 'spiewnik'
  if (name === 'mapa' || name === 'mapa-punkty') return 'mapa'
  if (name === 'chat' || name === 'chat-room') return 'chat'
  return ''
})

/** Liczba nieprzeczytanych wiadomości - plomba przy ikonie czatu. */
const unread = computed(() => chatUnreadTotal.value)
const badge = computed(() => (unread.value > 99 ? '99+' : String(unread.value)))
</script>

<template>
  <q-tabs
    :model-value="activeTab"
    align="justify"
    no-caps
    class="bottom-nav"
    style="min-height: 48px"
    data-testid="bottom-nav"
  >
    <q-route-tab
      name="plan"
      :to="{ name: 'plan' }"
      icon="mdi-calendar-month"
      :label="t('nav.plan')"
      style="min-height: 44px"
    />
    <q-route-tab
      name="modlitwy"
      :to="{ name: 'modlitwy' }"
      icon="mdi-book-open-variant"
      :label="t('nav.prayers')"
      style="min-height: 44px"
    />
    <q-route-tab
      name="spiewnik"
      :to="{ name: 'spiewnik' }"
      icon="mdi-music-note"
      :label="t('nav.songbook')"
      style="min-height: 44px"
    />
    <q-route-tab
      name="mapa"
      :to="{ name: 'mapa' }"
      icon="mdi-map-outline"
      :label="t('nav.map')"
      style="min-height: 44px"
    />
    <q-route-tab
      name="chat"
      :to="{ name: 'chat' }"
      icon="mdi-chat-outline"
      :label="t('nav.chat')"
      :aria-label="unread > 0 ? `${t('nav.chat')}: ${unread}` : t('nav.chat')"
      style="min-height: 44px"
      data-testid="bottom-nav-chat"
    >
      <q-badge
        v-if="unread > 0"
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
/* 5 zakładek musi zmieścić się na 360 px; Quasar domyślnie daje każdej min-width 72 px. */
.bottom-nav :deep(.q-tabs__content) {
  padding: 0;
}
.bottom-nav :deep(.q-tab) {
  flex: 1 1 0;
  min-width: 0;
  padding-inline: 4px;
}
.bottom-nav :deep(.q-tab__content) {
  min-width: 0;
  padding-inline: 4px;
}
.bottom-nav :deep(.q-tab__label) {
  font-size: 13px;
  white-space: nowrap;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
