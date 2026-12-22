<script setup lang="ts">
import ChatListPanel from '@ordynariat/ui/ChatListPanel.vue'
import ChatNewDirectDialog from '@ordynariat/ui/ChatNewDirectDialog.vue'
import type { ChatRoomColor } from '@ordynariat/shared'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useNetworkStatus } from '@/app/composables/useNetworkStatus'
import { loadRoomCache } from '@/features/chat/cache'
import { useChatStore } from '@/stores/chat'
import { useGroupFeaturesStore } from '@/stores/groupFeatures'
import { usePilgrimageStore } from '@/stores/pilgrimage'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const router = useRouter()
const chat = useChatStore()
const groupFeatures = useGroupFeaturesStore()
const pilgrimage = usePilgrimageStore()
const session = useSessionStore()
const { isOnline } = useNetworkStatus()

const showNewDirect = ref(false)
const cachedPreviews = ref<Record<string, string>>({})

const hydratePreviews = async () => {
  for (const r of chat.sortedRooms) {
    try {
      const cached = await loadRoomCache(r.id)
      const last = cached?.[cached.length - 1]
      if (last) {
        cachedPreviews.value[r.id] = last.type === 'poll' ? last.body || t('chat.poll.new') : last.body || ''
      }
    } catch {
      /* brak cache pokoju nie blokuje listy */
    }
  }
}

const load = async () => {
  // ADR-0117: przy wyłączonym czacie żadnego żądania ani startu realtime.
  if (groupFeatures.disabled.includes('chat')) return
  await chat.loadRooms()
  chat.ensureRealtime()
  void chat.loadRoomPrefs?.()
  void chat.loadDirectory?.()
  void hydratePreviews()
}

onMounted(() => {
  void load()
})

watch(
  () => pilgrimage.active?.id,
  () => {
    void load()
  },
)

const mergedLastBodies = computed(() => ({
  ...cachedPreviews.value,
  ...(chat.lastBodies || {}),
}))

const openRoom = (roomId: string) => {
  void router.push({ name: 'chat-room', params: { roomId } })
}

const openNewDirectModal = () => {
  showNewDirect.value = true
  void chat.loadDirectory?.()
}

const startDirectChat = async (userId: string) => {
  const room = await chat.openDirectRoom?.(userId)
  if (room) {
    void router.push({ name: 'chat-room', params: { roomId: room.id } })
  }
}
</script>

<template>
  <ChatListPanel
    :rooms="chat.sortedRooms"
    :current-user-id="session.userId || ''"
    :unread-counts="chat.unreadCounts || {}"
    :mention-room-ids="chat.mentionsByRoom || {}"
    :muted-room-ids="chat.mutedRoomIds || {}"
    :room-prefs="chat.prefsByRoom || {}"
    :last-bodies="mergedLastBodies"
    :offline="!isOnline"
    :realtime-connected="chat.realtimeConnected ?? true"
    :show-offline-banner="false"
    :loading="chat.loadingRooms"
    :error="chat.error || ''"
    :pilgrimage-title="pilgrimage.active?.name || ''"
    @select-room="openRoom"
    @retry="load"
    @open-new-direct="openNewDirectModal"
    @update-room-pref="
      (p: { roomId: string; folder: string; color: ChatRoomColor | '' }) =>
        chat.updateRoomPref?.(p.roomId, { folder: p.folder, color: p.color })
    "
  />

  <ChatNewDirectDialog
    v-model="showNewDirect"
    :items="chat.directory || []"
    :current-user-id="session.userId || ''"
    :loading="chat.loadingDirectory ?? false"
    @select="startDirectChat"
  />
</template>
