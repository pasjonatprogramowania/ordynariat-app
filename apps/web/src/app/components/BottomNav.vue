<script setup lang="ts">
/**
 * Dolna nawigacja mobilna - ładowana po pierwszym renderze (P-09).
 * QTab/QRouteTab (z TouchPan) nie jest potrzebny do pierwszego malowania.
 */
import { useI18n } from 'vue-i18n'
import { computed } from 'vue'
import { useChatStore } from '@/stores/chat'

const { t } = useI18n()
const chat = useChatStore()

/** Liczba nieprzeczytanych wiadomości - plomba przy ikonie czatu. */
const unread = computed(() => chat.totalUnread)
const badge = computed(() => (unread.value > 99 ? '99+' : String(unread.value)))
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
