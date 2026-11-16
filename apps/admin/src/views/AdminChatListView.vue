<script setup lang="ts">
import ChatListPanel from '@ordynariat/ui/ChatListPanel.vue'
import ChatNewDirectDialog from '@ordynariat/ui/ChatNewDirectDialog.vue'
import ChatNewGroupDialog from '@/components/chat/ChatNewGroupDialog.vue'
import { onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { useAdminChatStore } from '@/stores/chat'

const router = useRouter()
const chat = useAdminChatStore()
const context = useAdminContextStore()
const session = useAdminSessionStore()

const showNewDirect = ref(false)
const showNewGroup = ref(false)

const load = async () => {
  await chat.loadRooms()
  chat.ensureRealtime()
  void chat.loadRoomPrefs?.()
  void chat.loadDirectory?.()
}

onMounted(() => {
  void load()
})

watch(
  () => context.activeId,
  () => {
    void load()
  },
)

const openRoom = (roomId: string) => {
  void router.push({ name: 'admin-chat-room', params: { roomId } })
}

const openNewDirectModal = () => {
  showNewDirect.value = true
  void chat.loadDirectory?.()
}

const startDirectChat = async (userId: string) => {
  const room = await chat.openDirectRoom?.(userId)
  if (room) {
    void router.push({ name: 'admin-chat-room', params: { roomId: room.id } })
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
    :last-bodies="chat.lastBodies || {}"
    :realtime-connected="chat.realtimeConnected ?? true"
    :show-offline-banner="false"
    :loading="chat.loadingRooms"
    :pilgrimage-title="context.active?.name || ''"
    @select-room="openRoom"
    @open-new-direct="openNewDirectModal"
  />

  <ChatNewDirectDialog
    v-model="showNewDirect"
    :items="chat.directory || []"
    :current-user-id="session.userId || ''"
    :loading="chat.loadingDirectory ?? false"
    @select="startDirectChat"
  />

  <ChatNewGroupDialog v-model="showNewGroup" @open-room="openRoom" />

  <q-btn
    v-if="session.isStaff"
    class="q-ma-sm"
    color="primary"
    unelevated
    no-caps
    icon="mdi-account-group-outline"
    :label="$t('chat.group.newButton', 'Nowy czat grupy')"
    data-testid="admin-chat-new-group-btn"
    @click="showNewGroup = true"
  />
</template>
