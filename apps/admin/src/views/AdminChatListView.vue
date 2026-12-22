<script setup lang="ts">
import ChatListPanel from '@ordynariat/ui/ChatListPanel.vue'
import ChatNewDirectDialog from '@ordynariat/ui/ChatNewDirectDialog.vue'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import ChatNewGroupDialog from '@/components/chat/ChatNewGroupDialog.vue'
import type { ChatRoomColor } from '@ordynariat/shared'
import { getActivePinia } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'
import { useAdminChatStore } from '@/stores/chat'

const router = useRouter()
const { t } = useI18n()
const chat = useAdminChatStore()
const context = useAdminContextStore()
const session = useAdminSessionStore()
/** Widok montowany bez Pinii (testy) zostaje w trybie edycji. */
const viewMode = getActivePinia() ? useAdminViewModeStore() : { isPreview: false }

const showNewDirect = ref(false)
const showNewGroup = ref(false)

/** ADR-0117: czat wyłączony dla całej pielgrzymki - sam komunikat, bez danych i realtime. */
const chatDisabled = computed(() => Boolean(context.active?.chatDisabled))

const load = async () => {
  if (chatDisabled.value) {
    chat.stopRealtime()
    return
  }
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
  if (viewMode.isPreview) return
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
  <EmptyState v-if="chatDisabled" icon="mdi-message-off-outline" :title="t('chat.disabledForPilgrimage')">
    <q-btn
      color="primary"
      no-caps
      :label="t('chat.goToPilgrimages')"
      data-testid="chat-disabled-go-pilgrimages"
      @click="router.push({ name: 'admin-pilgrimages' })"
    />
  </EmptyState>
  <template v-else>
    <ChatListPanel
      :rooms="chat.sortedRooms"
      :current-user-id="session.userId || ''"
      :unread-counts="chat.unreadCounts || {}"
      :mention-room-ids="chat.mentionsByRoom || {}"
      :muted-room-ids="chat.mutedRoomIds || {}"
      :room-prefs="chat.prefsByRoom || {}"
      :last-bodies="chat.lastBodies || {}"
      :realtime-connected="chat.realtimeConnected ?? true"
      :show-offline-banner="false"
      :loading="chat.loadingRooms"
      :pilgrimage-title="context.active?.name || ''"
      :can-create-group-chat="Boolean(session.isStaff) && !viewMode.isPreview"
      :show-new-direct-button="!viewMode.isPreview"
      @select-room="openRoom"
      @open-new-direct="openNewDirectModal"
      @open-new-group-chat="showNewGroup = true"
      @update-room-pref="
        (p: { roomId: string; folder: string; color: ChatRoomColor | '' }) =>
          chat.updateRoomPref?.(p.roomId, { folder: p.folder, color: p.color })
      "
    />

    <ChatNewDirectDialog
      v-if="!viewMode.isPreview"
      v-model="showNewDirect"
      :items="chat.directory || []"
      :current-user-id="session.userId || ''"
      :loading="chat.loadingDirectory ?? false"
      @select="startDirectChat"
    />

    <ChatNewGroupDialog v-if="!viewMode.isPreview" v-model="showNewGroup" @open-room="openRoom" />
  </template>
</template>
