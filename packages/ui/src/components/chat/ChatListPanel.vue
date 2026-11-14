<script setup lang="ts">
import type { ChatRoom } from '@ordynariat/shared'
import { QBanner, QBtn, QChip, QIcon, QInput, QPage, QSpinner } from 'quasar'
import { computed, ref } from 'vue'
import { formatChatTime, getRoomDisplayName, roomInitials } from '../../utils/chat.js'
import { useChatText } from './useChatText.js'

type FilterKind = 'all' | 'group' | 'pilgrimage' | 'direct' | 'mentions'

const props = withDefaults(
  defineProps<{
    rooms: ChatRoom[]
    currentUserId: string
    unreadCounts?: Record<string, number>
    mentionRoomIds?: Record<string, number>
    mutedRoomIds?: Record<string, boolean>
    lastBodies?: Record<string, string>
    offline?: boolean
    realtimeConnected?: boolean
    showOfflineBanner?: boolean
    showNewDirectButton?: boolean
    loading?: boolean
    pilgrimageTitle?: string
  }>(),
  {
    unreadCounts: () => ({}),
    mentionRoomIds: () => ({}),
    mutedRoomIds: () => ({}),
    lastBodies: () => ({}),
    offline: false,
    realtimeConnected: true,
    showOfflineBanner: true,
    showNewDirectButton: true,
    loading: false,
    pilgrimageTitle: '',
  },
)

const emit = defineEmits<{
  (e: 'selectRoom', roomId: string): void
  (e: 'openNewDirect'): void
}>()

const { t } = useChatText()
const search = ref('')
const filter = ref<FilterKind>('all')

const totalMentions = computed(() =>
  Object.values(props.mentionRoomIds).reduce((sum, n) => sum + (Number(n) || 0), 0),
)

const filteredRooms = computed(() => {
  const q = search.value.trim().toLowerCase()
  return [...props.rooms]
    .sort((a, b) => {
      const ta = a.lastMessageAt || ''
      const tb = b.lastMessageAt || ''
      if (ta !== tb) return tb.localeCompare(ta)
      return getRoomDisplayName(a, props.currentUserId).localeCompare(
        getRoomDisplayName(b, props.currentUserId),
        'pl',
      )
    })
    .filter((r) => {
      const kind = r.roomType || (r.group ? 'group' : 'pilgrimage')
      if (filter.value === 'group' && kind !== 'group') return false
      if (filter.value === 'pilgrimage' && kind !== 'pilgrimage') return false
      if (filter.value === 'direct' && kind !== 'direct') return false
      if (filter.value === 'mentions' && (props.mentionRoomIds[r.id] ?? 0) <= 0) return false
      if (!q) return true
      const name = getRoomDisplayName(r, props.currentUserId).toLowerCase()
      const desc = (r.description || '').toLowerCase()
      const last = (props.lastBodies[r.id] || '').toLowerCase()
      return name.includes(q) || desc.includes(q) || last.includes(q)
    })
})

const hasRooms = computed(() => filteredRooms.value.length > 0)
const isOnline = computed(() => props.realtimeConnected && !props.offline)
</script>

<template>
  <QPage class="chat-list-page">
    <QBanner
      v-if="offline && showOfflineBanner"
      dense
      class="bg-warning text-dark q-ma-sm rounded-borders"
      data-testid="chat-offline-banner"
    >
      <template #avatar>
        <QIcon name="mdi-wifi-off" />
      </template>
      {{ t('chat.offlineBanner', 'Jesteś offline — wiadomości wyślesz po powrocie sieci.') }}
    </QBanner>

    <div class="chat-list-top">
      <QInput
        v-model="search"
        dense
        outlined
        rounded
        clearable
        :placeholder="t('chat.searchPlaceholder', 'Szukaj rozmowy lub osoby…')"
        input-style="font-size:16px;"
        data-testid="chat-search-input"
      >
        <template #prepend>
          <QIcon name="mdi-magnify" />
        </template>
      </QInput>

      <div class="row items-center justify-between q-mt-xs q-px-xs">
        <div class="row items-center q-gutter-x-xs text-caption chat-muted-text">
          <span
            class="chat-status-dot"
            :class="isOnline ? 'chat-status-dot--online' : 'chat-status-dot--offline'"
          />
          <span>
            {{ isOnline ? t('chat.status.online', 'Na żywo') : t('chat.status.offline', 'Tryb offline') }}
          </span>
        </div>
        <span v-if="pilgrimageTitle" class="text-caption text-weight-medium ellipsis">
          {{ pilgrimageTitle }}
        </span>
      </div>

      <div class="chat-filters-row" role="tablist">
        <QChip
          clickable
          :outline="filter !== 'all'"
          :color="filter === 'all' ? 'primary' : undefined"
          :text-color="filter === 'all' ? 'white' : undefined"
          class="chat-filter-chip"
          data-testid="chat-filter-all"
          @click="filter = 'all'"
        >
          {{ t('chat.filterAll', 'Wszystkie') }}
        </QChip>
        <QChip
          clickable
          :outline="filter !== 'group'"
          :color="filter === 'group' ? 'primary' : undefined"
          :text-color="filter === 'group' ? 'white' : undefined"
          class="chat-filter-chip"
          data-testid="chat-filter-groups"
          @click="filter = 'group'"
        >
          {{ t('chat.filterGroups', 'Grupy') }}
        </QChip>
        <QChip
          clickable
          :outline="filter !== 'pilgrimage'"
          :color="filter === 'pilgrimage' ? 'primary' : undefined"
          :text-color="filter === 'pilgrimage' ? 'white' : undefined"
          class="chat-filter-chip"
          data-testid="chat-filter-pilgrimage"
          @click="filter = 'pilgrimage'"
        >
          {{ t('chat.filterPilgrimage', 'Pielgrzymka') }}
        </QChip>
        <QChip
          clickable
          :outline="filter !== 'direct'"
          :color="filter === 'direct' ? 'primary' : undefined"
          :text-color="filter === 'direct' ? 'white' : undefined"
          class="chat-filter-chip"
          data-testid="chat-filter-direct"
          @click="filter = 'direct'"
        >
          {{ t('chat.filterDirect', 'Prywatne') }}
        </QChip>
        <QChip
          clickable
          :outline="filter !== 'mentions'"
          :color="filter === 'mentions' ? 'primary' : undefined"
          :text-color="filter === 'mentions' ? 'white' : undefined"
          class="chat-filter-chip"
          data-testid="chat-filter-mentions"
          @click="filter = 'mentions'"
        >
          <QIcon name="mdi-at" size="16px" class="q-mr-xs" />
          <span>{{ t('chat.filterMentions', 'Wzmianki i odpowiedzi') }}</span>
          <span
            v-if="totalMentions > 0"
            class="chat-chip-counter q-ml-xs"
            data-testid="chat-mentions-total-badge"
          >
            {{ totalMentions }}
          </span>
        </QChip>
      </div>
    </div>

    <div class="chat-list-body">
      <div v-if="loading && !rooms.length" class="row justify-center q-pa-lg">
        <QSpinner color="primary" size="36px" />
      </div>

      <div v-else-if="!hasRooms" class="chat-list-empty">
        <QIcon name="mdi-chat-outline" size="40px" />
        <div>
          {{
            search.trim()
              ? t('chat.emptySearch', 'Brak rozmów pasujących do wyszukiwania.')
              : filter === 'mentions'
                ? t('chat.emptyMentions', 'Brak nowych wzmianek i odpowiedzi.')
                : t('chat.emptyRooms', 'Brak dostępnych pokoi czatu.')
          }}
        </div>
      </div>

      <div v-else class="chat-list-rows">
        <button
          v-for="room in filteredRooms"
          :key="room.id"
          type="button"
          class="chat-room-row"
          :data-testid="`chat-room-${room.id}`"
          @click="emit('selectRoom', room.id)"
        >
          <div class="chat-room-avatar-wrap">
            <div class="chat-room-avatar">
              {{ roomInitials(getRoomDisplayName(room, currentUserId)) }}
            </div>
            <span
              class="chat-room-avatar-dot chat-status-dot"
              :class="isOnline ? 'chat-status-dot--online' : 'chat-status-dot--offline'"
            />
          </div>

          <div class="chat-room-main">
            <div class="chat-room-top">
              <span class="chat-room-name row items-center no-wrap q-gutter-x-xs">
                <span class="ellipsis">{{ getRoomDisplayName(room, currentUserId) }}</span>
                <QIcon
                  v-if="mutedRoomIds[room.id]"
                  name="mdi-bell-off-outline"
                  size="15px"
                  class="chat-muted-text"
                  :data-testid="`chat-badge-muted-${room.id}`"
                />
              </span>
              <span class="chat-room-time">{{ formatChatTime(room.lastMessageAt, true) }}</span>
            </div>

            <div class="chat-room-bottom">
              <span class="chat-room-preview">
                <span v-if="room.roomType === 'direct'" class="chat-direct-tag">1-na-1</span>
                {{
                  lastBodies[room.id] ||
                  room.description ||
                  (room.roomType === 'pilgrimage'
                    ? t('chat.roomKindPilgrimage', 'Kanał całej pielgrzymki')
                    : room.roomType === 'direct'
                      ? t('chat.roomKindDirect', 'Prywatna rozmowa')
                      : t('chat.roomKindGroup', 'Czat grupowy'))
                }}
              </span>

              <span class="row items-center no-wrap q-gutter-x-xs">
                <span
                  v-if="(mentionRoomIds[room.id] ?? 0) > 0"
                  class="chat-mention-badge"
                  :data-testid="`chat-badge-mention-${room.id}`"
                >
                  @{{ (mentionRoomIds[room.id] ?? 0) > 1 ? mentionRoomIds[room.id] : '' }}
                </span>
                <span
                  v-if="(unreadCounts[room.id] ?? 0) > 0"
                  class="chat-unread-badge"
                  :data-testid="`chat-badge-unread-${room.id}`"
                >
                  {{ unreadCounts[room.id] }}
                </span>
              </span>
            </div>
          </div>
        </button>
      </div>
    </div>

    <div v-if="showNewDirectButton" class="chat-list-bottom-cta">
      <QBtn
        color="primary"
        unelevated
        rounded
        no-caps
        icon="mdi-plus"
        class="full-width"
        style="min-height: 44px"
        data-testid="chat-new-direct-btn"
        :label="t('chat.direct.newButton', 'Nowa rozmowa 1-na-1')"
        @click="emit('openNewDirect')"
      />
    </div>
  </QPage>
</template>
