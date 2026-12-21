<script setup lang="ts">
import type { ChatRoom, ChatRoomColor, ChatRoomPref } from '@ordynariat/shared'
import { AnimatePresence, motion } from 'motion-v'
import { QBanner, QBtn, QIcon, QInput, QSpinner } from 'quasar'
import { computed, ref } from 'vue'
import { fadeSlideDownVariants } from '../../motion.js'
import { formatChatTime, getDirectPeerId, getRoomDisplayName, roomInitials } from '../../utils/chat.js'
import UserAvatar from '../UserAvatar.vue'
import ChatRoomPrefsDialog from './ChatRoomPrefsDialog.vue'
import { useChatText } from './useChatText.js'

type FilterKind = 'all' | 'group' | 'pilgrimage' | 'direct' | 'mentions'

const props = withDefaults(
  defineProps<{
    rooms: ChatRoom[]
    currentUserId: string
    unreadCounts?: Record<string, number>
    mentionRoomIds?: Record<string, number>
    mutedRoomIds?: Record<string, boolean>
    roomPrefs?: Record<string, ChatRoomPref>
    lastBodies?: Record<string, string>
    offline?: boolean
    realtimeConnected?: boolean
    showOfflineBanner?: boolean
    showNewDirectButton?: boolean
    /** Sztab moze zalozyc czat grupy - widoczny przycisk przy wyszukiwarce. */
    canCreateGroupChat?: boolean
    loading?: boolean
    /** Błąd wczytywania listy pokoi; odróżnia awarię od pustej listy. */
    error?: string
    pilgrimageTitle?: string
  }>(),
  {
    unreadCounts: () => ({}),
    mentionRoomIds: () => ({}),
    mutedRoomIds: () => ({}),
    roomPrefs: () => ({}),
    lastBodies: () => ({}),
    offline: false,
    realtimeConnected: true,
    showOfflineBanner: true,
    showNewDirectButton: true,
    canCreateGroupChat: false,
    loading: false,
    error: '',
    pilgrimageTitle: '',
  },
)

const emit = defineEmits<{
  (e: 'selectRoom', roomId: string): void
  (e: 'openNewDirect', query?: string): void
  (e: 'openNewGroupChat'): void
  (e: 'retry'): void
  (e: 'updateRoomPref', payload: { roomId: string; folder: string; color: ChatRoomColor | '' }): void
}>()

const { t } = useChatText()
const search = ref('')
const filter = ref<FilterKind>('all')
const activeFolder = ref<string>('')
const filterMenuOpen = ref(false)
const prefsDialogRoom = ref<ChatRoom | null>(null)

const distinctFolders = computed(() => {
  const seen = new Set<string>()
  for (const pref of Object.values(props.roomPrefs)) {
    const f = pref.folder?.trim()
    if (f) seen.add(f)
  }
  return [...seen].sort((a, b) => a.localeCompare(b, 'pl'))
})

const openPrefsForRoom = (room: ChatRoom): void => {
  prefsDialogRoom.value = room
}

const savePrefsForRoom = (payload: { folder: string; color: ChatRoomColor | '' }): void => {
  const room = prefsDialogRoom.value
  if (!room) return
  emit('updateRoomPref', { roomId: room.id, ...payload })
  if (activeFolder.value && payload.folder !== activeFolder.value) {
    activeFolder.value = ''
  }
}

const selectFilter = (value: FilterKind): void => {
  filter.value = value
  filterMenuOpen.value = false
}

const filterOptions = computed(() => [
  { value: 'all' as const, key: 'all', icon: 'mdi-forum-outline', label: t('chat.filterAll', 'Wszystkie') },
  {
    value: 'group' as const,
    key: 'groups',
    icon: 'mdi-account-group-outline',
    label: t('chat.filterGroups', 'Grupy'),
  },
  {
    value: 'pilgrimage' as const,
    key: 'pilgrimage',
    icon: 'mdi-flag-outline',
    label: t('chat.filterPilgrimage', 'Pielgrzymka'),
  },
  {
    value: 'direct' as const,
    key: 'direct',
    icon: 'mdi-account-outline',
    label: t('chat.filterDirect', 'Prywatne'),
  },
  {
    value: 'mentions' as const,
    key: 'mentions',
    icon: 'mdi-at',
    label: t('chat.filterMentions', 'Wzmianki i odpowiedzi'),
  },
])

const totalMentions = computed(() =>
  Object.values(props.mentionRoomIds).reduce((sum, n) => sum + (Number(n) || 0), 0),
)

/** Uid rozmówcy wiersza 1-na-1 (awatar z uid); pusty string dla grup i kanałów. */
const directPeerUid = (room: ChatRoom): string => getDirectPeerId(room, props.currentUserId) ?? ''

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
      if (activeFolder.value && (props.roomPrefs[r.id]?.folder || '').trim() !== activeFolder.value) {
        return false
      }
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
  <div class="chat-list-page">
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
      <div class="chat-search-row">
        <QInput
          v-model="search"
          dense
          outlined
          rounded
          clearable
          class="col"
          :placeholder="t('chat.searchPlaceholder', 'Szukaj rozmowy lub osoby…')"
          :aria-label="t('chat.searchPlaceholder', 'Szukaj rozmowy lub osoby…')"
          input-style="font-size:max(16px, var(--fs-md));"
          data-testid="chat-search-input"
        >
          <template #prepend>
            <QIcon name="mdi-magnify" />
          </template>
        </QInput>

        <div class="chat-filter-wrap">
          <QBtn
            v-if="canCreateGroupChat"
            flat
            round
            icon="mdi-account-group-outline"
            class="chat-filter-toggle"
            data-testid="chat-new-group-btn"
            :aria-label="t('chat.group.newButton', 'Nowy czat grupy')"
            :title="t('chat.group.newButton', 'Nowy czat grupy')"
            style="min-width: 44px; min-height: 44px"
            @click.stop="emit('openNewGroupChat')"
          />
          <QBtn
            flat
            round
            icon="mdi-filter-variant"
            :color="filter !== 'all' ? 'primary' : undefined"
            class="chat-filter-toggle"
            data-testid="chat-filter-menu"
            :aria-label="t('chat.filters', 'Filtry rozmów')"
            :aria-expanded="filterMenuOpen"
            style="min-width: 44px; min-height: 44px"
            @click.stop="filterMenuOpen = !filterMenuOpen"
          >
            <span
              v-if="totalMentions > 0"
              class="chat-mentions-badge"
              data-testid="chat-mentions-total-badge"
            >
              {{ totalMentions }}
            </span>
          </QBtn>
          <AnimatePresence>
            <motion.div
              v-if="filterMenuOpen"
              class="chat-filter-menu"
              role="menu"
              :variants="fadeSlideDownVariants"
              initial="hidden"
              animate="visible"
              exit="exit"
            >
              <button
                v-for="opt in filterOptions"
                :key="opt.value"
                type="button"
                role="menuitem"
                class="chat-filter-menu-item"
                :class="{ 'chat-filter-menu-item--active': filter === opt.value }"
                :data-testid="`chat-filter-${opt.key}`"
                @click="selectFilter(opt.value)"
              >
                <QIcon :name="opt.icon" size="18px" />
                <span class="ellipsis">{{ opt.label }}</span>
                <QIcon v-if="filter === opt.value" name="mdi-check" size="16px" class="q-ml-auto" />
              </button>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      <div v-if="distinctFolders.length" class="chat-folder-bar" data-testid="chat-folder-bar">
        <button
          type="button"
          class="chat-folder-pill"
          :class="{ 'chat-folder-pill--active': activeFolder === '' }"
          data-testid="chat-folder-chip-all"
          @click="activeFolder = ''"
        >
          {{ t('chat.filterAll', 'Wszystkie') }}
        </button>
        <button
          v-for="folderName in distinctFolders"
          :key="folderName"
          type="button"
          class="chat-folder-pill"
          :class="{ 'chat-folder-pill--active': activeFolder === folderName }"
          :data-testid="`chat-folder-chip-${folderName}`"
          @click="activeFolder = activeFolder === folderName ? '' : folderName"
        >
          {{ folderName }}
        </button>
      </div>
    </div>

    <div class="chat-list-body">
      <button
        v-if="search.trim() && showNewDirectButton"
        type="button"
        class="chat-room-row chat-new-direct-row"
        data-testid="chat-new-direct-btn"
        @click="emit('openNewDirect', search.trim())"
      >
        <div class="chat-room-avatar-wrap">
          <div class="chat-room-avatar"><QIcon name="mdi-account-plus-outline" size="20px" /></div>
        </div>
        <div class="chat-room-main">
          <div class="chat-room-top">
            <span class="chat-room-name">{{ t('chat.direct.newButton', 'Nowa rozmowa 1-na-1') }}</span>
          </div>
          <div class="chat-room-bottom">
            <span class="chat-room-preview">
              {{ t('chat.direct.startWith', 'Zacznij rozmowę') }}: „{{ search.trim() }}”
            </span>
          </div>
        </div>
      </button>

      <div v-if="loading && !rooms.length" class="row justify-center q-pa-lg">
        <QSpinner color="primary" size="36px" />
      </div>

      <div
        v-else-if="error && !rooms.length"
        class="chat-list-empty"
        data-testid="chat-list-error"
        role="alert"
      >
        <QIcon name="mdi-alert-circle-outline" size="40px" />
        <div>{{ error }}</div>
        <QBtn flat no-caps :label="t('common.retry', 'Spróbuj ponownie')" @click="emit('retry')" />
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
        <div
          v-for="room in filteredRooms"
          :key="room.id"
          class="chat-room-row-wrap"
          :class="roomPrefs[room.id]?.color ? `chat-room-row--color-${roomPrefs[room.id]?.color}` : ''"
        >
          <button
            type="button"
            class="chat-room-row"
            :data-testid="`chat-room-${room.id}`"
            @click="emit('selectRoom', room.id)"
          >
            <div class="chat-room-avatar-wrap">
              <div class="chat-room-avatar">
                <UserAvatar
                  v-if="directPeerUid(room)"
                  :uid="directPeerUid(room)"
                  :name="getRoomDisplayName(room, currentUserId)"
                  size="36px"
                  decorative
                />
                <template v-else>
                  {{ roomInitials(getRoomDisplayName(room, currentUserId)) }}
                </template>
              </div>
              <span
                class="chat-room-avatar-dot chat-status-dot"
                :class="isOnline ? 'chat-status-dot--online' : 'chat-status-dot--offline'"
              />
            </div>

            <div class="chat-room-main">
              <div class="chat-room-top">
                <span class="chat-room-name row items-center no-wrap q-gutter-x-xs">
                  <span
                    v-if="roomPrefs[room.id]?.color"
                    class="chat-color-dot"
                    :class="`chat-color-dot--${roomPrefs[room.id]?.color}`"
                  />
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
                  <span v-if="roomPrefs[room.id]?.folder" class="chat-room-folder-badge q-mr-xs">
                    {{ roomPrefs[room.id]?.folder }}
                  </span>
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
          <QBtn
            flat
            round
            icon="mdi-folder-outline"
            class="chat-room-organize-btn"
            :aria-label="`Folder i kolor: ${getRoomDisplayName(room, currentUserId)}`"
            :data-testid="`chat-organize-room-${room.id}`"
            @click.stop="openPrefsForRoom(room)"
          />
        </div>
      </div>
    </div>

    <ChatRoomPrefsDialog
      :model-value="Boolean(prefsDialogRoom)"
      :room-name="prefsDialogRoom ? getRoomDisplayName(prefsDialogRoom, currentUserId) : ''"
      :initial-folder="prefsDialogRoom ? roomPrefs[prefsDialogRoom.id]?.folder || '' : ''"
      :initial-color="prefsDialogRoom ? roomPrefs[prefsDialogRoom.id]?.color || '' : ''"
      :existing-folders="distinctFolders"
      @update:model-value="
        (v) => {
          if (!v) prefsDialogRoom = null
        }
      "
      @save="savePrefsForRoom"
    />
  </div>
</template>
