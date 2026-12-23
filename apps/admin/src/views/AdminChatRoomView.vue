<script setup lang="ts">
import { decryptAttachment } from '@ordynariat/api-client'
import type { ChatMessage, ChatPinExpiryPreset, ChatPinKind, ChatRoomColor } from '@ordynariat/shared'
import ChatE2eeDialog from '@ordynariat/ui/ChatE2eeDialog.vue'
import ChatE2eeQrUnlockDialog from '@ordynariat/ui/ChatE2eeQrUnlockDialog.vue'
import ChatRoomPanel from '@ordynariat/ui/ChatRoomPanel.vue'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { createChatFileDecryptor } from '@ordynariat/ui/composables/useChatFileDecryptor'
import { getActivePinia } from 'pinia'
import { Notify, QBanner, QBtn, QIcon } from 'quasar'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminClient, adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'
import { useAdminChatStore } from '@/stores/chat'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const chat = useAdminChatStore()
const context = useAdminContextStore()
const session = useAdminSessionStore()
/** Widok montowany bez Pinii (testy) zostaje w trybie edycji. */
const viewMode = getActivePinia() ? useAdminViewModeStore() : { isPreview: false }

const sending = ref(false)
const sendError = ref('')
const qrUnlockOpen = ref(false)
const mapPoints = ref<Array<{ id: string; name: string }>>([])

const roomId = computed(() => String(route.params.roomId || ''))
/** ADR-0117: czat wyłączony dla całej pielgrzymki - sam komunikat, bez danych i realtime. */
const chatDisabled = computed(() => Boolean(context.active?.chatDisabled))
const room = computed(() => chat.rooms.find((r) => r.id === roomId.value) ?? null)
const messages = computed(() => chat.messagesByRoom[roomId.value] || [])
const pins = computed(() => chat.pinsByRoom?.[roomId.value] || [])
const mentionGroups = computed(() => chat.mentionGroupsByRoom?.[roomId.value] || [])
const loading = computed(() => Boolean(chat.loadingMessages?.[roomId.value]))
const muted = computed(() => Boolean(chat.mutedRoomIds?.[roomId.value]))
const roomPref = computed(() => chat.prefsByRoom?.[roomId.value] ?? null)
const existingFolders = computed(() => {
  const seen = new Set<string>()
  for (const p of Object.values(chat.prefsByRoom || {})) {
    const f = p.folder?.trim()
    if (f) seen.add(f)
  }
  return [...seen].sort((a, b) => a.localeCompare(b, 'pl'))
})
const officialPhone = computed(() => (chat.officialPhoneForRoom ? chat.officialPhoneForRoom(room.value) : ''))

const loadMapPoints = async () => {
  if (!context.activeId) return
  const res = await adminRepos.mapPoints.list(context.activeId)
  if (res.ok) {
    mapPoints.value = res.data.map((mp) => ({ id: mp.id, name: mp.name }))
  }
}

const loadExtra = () => {
  for (const m of messages.value) {
    if (m.type === 'poll' && m.poll) void chat.loadPoll?.(m.poll)
    if (m.id && !String(m.id).startsWith('tmp_')) void chat.loadReactions?.(m.id)
  }
}

const load = async () => {
  if (chatDisabled.value) {
    chat.stopRealtime()
    return
  }
  // Załączniki czatu to pliki chronione - adresy wymagają tokenu plików. Bez czekania:
  // cache pokoju pokazujemy od razu (AGENTS.md § 8.4), adresy przeliczą się po tokenie.
  refreshFileToken()
  if (!chat.rooms.length) await chat.loadRooms()
  await chat.loadMessages(roomId.value)
  chat.ensureRealtime()
  void chat.loadPins?.(roomId.value)
  void chat.loadMentionGroups?.(roomId.value)
  void chat.loadDirectory?.()
  void chat.loadRoomPrefs?.()
  void chat.loadAttendance?.(roomId.value)
  void loadMapPoints()
  loadExtra()
  chat.markRead?.(roomId.value)
}

onMounted(() => {
  void load()
})

watch(roomId, () => {
  sendError.value = ''
  // Odszyfrowane pliki poprzedniego pokoju nie zostają w pamięci.
  fileDecryptor.dispose()
  void load()
})

watch(
  () => context.activeId,
  (nextId) => {
    if (nextId && !chat.rooms.length) {
      void load()
    }
  },
)

/** Rośnie po pobraniu tokenu plików: adresy jawnych załączników przeliczają się reaktywnie. */
const fileTokenVersion = ref(0)
const refreshFileToken = (): void => {
  void adminClient.ensureFileToken().then(() => {
    fileTokenVersion.value++
  })
}

const fileUrlResolver = (msg: ChatMessage, name: string): string => {
  void fileTokenVersion.value
  try {
    return adminClient.fileUrl('chat_messages', msg.id, name)
  } catch {
    return ''
  }
}

/** Załączniki E2E (ADR-0062): szyfrogram → `objectURL`, zwalniane po wyjściu z pokoju. */
const fileDecryptor = createChatFileDecryptor({
  fileUrl: fileUrlResolver,
  decrypt: decryptAttachment,
  beforeFetch: () => adminClient.ensureFileToken(),
})
onBeforeUnmount(() => fileDecryptor.dispose())

const handlePublishNews = async (payload: { title: string; body: string }): Promise<void> => {
  const result = await adminRepos.news.create({
    pilgrimage: context.activeId,
    title: payload.title,
    body: payload.body,
    isPublished: true,
    publishedAt: new Date().toISOString(),
    authorName: session.user?.name?.trim() || 'Organizator',
  })
  if (result.ok) {
    Notify.create({ type: 'positive', message: 'Aktualność opublikowana.' })
  } else {
    Notify.create({ type: 'negative', message: 'Nie udało się zapisać aktualności.' })
  }
}

/** Ogłoszenie z czatu: ten sam wpis w Aktualnościach + wiadomość w pokoju. */
const handleCreateAnnouncement = async (payload: { title: string; body: string }): Promise<void> => {
  const result = await adminRepos.news.create({
    pilgrimage: context.activeId,
    title: payload.title,
    body: payload.body,
    isPublished: true,
    publishedAt: new Date().toISOString(),
    authorName: session.user?.name?.trim() || 'Organizator',
  })
  if (!result.ok) {
    Notify.create({ type: 'negative', message: 'Nie udało się dodać ogłoszenia.' })
    return
  }
  const text = payload.title ? `${payload.title}\n${payload.body}` : payload.body
  const sent = await chat.sendText(roomId.value, text)
  Notify.create(
    sent && !sent.ok
      ? { type: 'warning', message: 'Ogłoszenie dodane, ale wiadomość na czacie nie została wysłana.' }
      : { type: 'positive', message: 'Ogłoszenie dodane.' },
  )
}

const handleCreateAttendance = async (payload: {
  title: string
  deadline: string
  userIds: string[]
}): Promise<void> => {
  const res = await chat.createAttendance?.({ room: roomId.value, ...payload })
  if (res && !res.ok) {
    Notify.create({
      type: 'negative',
      message: res.error?.message || 'Nie udało się utworzyć sprawdzenia obecności.',
    })
  } else if (res?.ok) {
    Notify.create({ type: 'positive', message: 'Utworzono sprawdzenie obecności.' })
  }
}

const handleConfirmAttendance = async (payload: { checkId: string; code: string }): Promise<void> => {
  const res = await chat.confirmAttendance?.(payload.checkId, payload.code)
  if (res && !res.ok) {
    Notify.create({
      type: 'negative',
      message: res.error?.message || 'Nie udało się potwierdzić obecności.',
    })
  } else if (res?.ok) {
    Notify.create({ type: 'positive', message: 'Obecność potwierdzona — oznaczono jako obecny.' })
  }
}

/** ADR-0063: usunięcie wiadomości (nagrobek) — potwierdzenie jest już w panelu. */
const handleDeleteMessage = async (messageId: string): Promise<void> => {
  const res = await chat.deleteMessage?.(messageId)
  if (res && !res.ok) Notify.create({ type: 'negative', message: 'Nie udało się usunąć wiadomości.' })
}

/** Ręczne dopisywanie osób do grupy pokoju (ADR-0053) — admin i opiekun grupy. */
const handleAddGroupMembers = async (userIds: string[]): Promise<void> => {
  const res = await chat.addGroupMembers?.(roomId.value, userIds)
  if (!res || !res.ok) {
    Notify.create({ type: 'negative', message: 'Nie udało się dodać osób do grupy.' })
    return
  }
  if (res.data.updated === 0) {
    Notify.create({
      type: 'warning',
      message: 'Nie dodano nikogo — wybrane osoby nie mają rekordu uczestnika w tej pielgrzymce.',
    })
    return
  }
  Notify.create({ type: 'positive', message: `Dodano do grupy: ${res.data.updated}.` })
  void adminRepos.accessLogs.logClientEvent({
    action: 'assign_group',
    pilgrimageId: context.activeId,
    count: res.data.updated,
  })
}

/** ADR-0063: grupy wzmianek (`@tag`) zarządzane przez sztab. */
const handleCreateMentionGroup = async (payload: { tag: string; members: string[] }): Promise<void> => {
  const res = await chat.createMentionGroup?.(roomId.value, payload)
  if (res && !res.ok) Notify.create({ type: 'negative', message: 'Nie udało się zapisać grupy wzmianek.' })
}

const handleDeleteMentionGroup = async (groupId: string): Promise<void> => {
  const res = await chat.deleteMentionGroup?.(roomId.value, groupId)
  if (res && !res.ok) Notify.create({ type: 'negative', message: 'Nie udało się usunąć grupy.' })
}

const panel = ref<InstanceType<typeof ChatRoomPanel> | null>(null)
/**
 * Tekst nieudanej wiadomości, którego nie dało się wrócić do pola (inny pokój albo nowa
 * treść w polu). Leży w magazynie, więc przeżywa wyjście na listę; klucz ma osobę i pokój (#810).
 */
const unsentKey = (room: string): string => `${session.userId}:${room}`
const unsentText = computed(() => chat.unsentByRoom[unsentKey(roomId.value)] ?? '')

const restoreUnsent = (): void => {
  const key = unsentKey(roomId.value)
  const text = chat.unsentByRoom[key]
  if (!text) return
  if (panel.value?.restoreDraft({ body: text, mentions: [] }, { append: true })) {
    delete chat.unsentByRoom[key]
  }
}

const discardUnsent = (): void => {
  delete chat.unsentByRoom[unsentKey(roomId.value)]
}

const handleSendText = async (payload: { body: string; replyTo?: string; mentions: string[] }) => {
  if (sending.value) return
  sending.value = true
  sendError.value = ''
  const room = roomId.value
  const key = unsentKey(room)
  try {
    const res = await chat.sendText(room, payload.body, {
      replyTo: payload.replyTo,
      mentions: payload.mentions,
    })
    if (res && !res.ok) {
      const message = res.error?.message || 'Nie udało się wysłać wiadomości.'
      const restored = roomId.value === room && Boolean(panel.value?.restoreDraft(payload))
      if (!restored) {
        // Druga nieudana wiadomość nie zastępuje pierwszej.
        const earlier = chat.unsentByRoom[key]
        chat.unsentByRoom[key] = earlier ? `${earlier}\n${payload.body}` : payload.body
      }
      // Po zmianie konta następna osoba nie dostaje cudzego błędu.
      if (unsentKey(room) !== key) return
      // Błąd zawsze widoczny: w tym pokoju pod polem, w innym powiadomieniem.
      if (roomId.value === room) sendError.value = message
      else Notify.create({ type: 'negative', message })
    }
  } finally {
    sending.value = false
  }
}

const handleSendFiles = async (payload: {
  files: File[]
  kind: 'image' | 'video' | 'audio' | 'file'
  body: string
  replyTo?: string
  mentions: string[]
}) => {
  if (sending.value || !payload.files.length) return
  sending.value = true
  sendError.value = ''
  try {
    const res = await chat.sendFiles(roomId.value, payload.files, payload.kind, payload.body, {
      replyTo: payload.replyTo,
      mentions: payload.mentions,
    })
    if (res && !res.ok) {
      sendError.value = res.error?.message || 'Nie udało się przesłać załącznika.'
    }
  } finally {
    sending.value = false
  }
}

const handleCreatePoll = async (payload: { question: string; options: string[]; multi: boolean }) => {
  sendError.value = ''
  const res = await chat.createPoll?.(roomId.value, payload.question, payload.options, payload.multi)
  if (res && !res.ok) sendError.value = res.error?.message || 'Nie udało się dodać ankiety.'
}

const handleCreatePin = async (payload: {
  kind: ChatPinKind
  title: string
  body: string
  expiresPreset: ChatPinExpiryPreset
  eventAt?: string
  mapPoint?: string
  message?: string
}) => {
  await chat.createPin?.(roomId.value, payload)
}

const handleUpdatePin = async (payload: {
  pinId: string
  kind: ChatPinKind
  title: string
  body: string
  expiresPreset: ChatPinExpiryPreset
  eventAt?: string
  mapPoint?: string
}) => {
  await chat.updatePin?.(roomId.value, payload.pinId, payload)
}

const handleOpenDirect = async (userId: string) => {
  const dm = await chat.openDirectRoom?.(userId)
  if (dm) {
    void router.push({ name: 'admin-chat-room', params: { roomId: dm.id } })
  }
}

/** #724: odblokowanie czatu na tym urządzeniu kodem QR z zalogowanego telefonu. */
const openQrUnlock = (): void => {
  chat.closeE2eeRecoveryDialog()
  qrUnlockOpen.value = true
}

const handleQrUnlocked = async (payload: { pairingId: string; wrappedPayload: string }): Promise<void> => {
  if (await chat.completeE2eeQrUnlock(payload.pairingId, payload.wrappedPayload)) {
    await chat.ensureE2eeRoom(roomId.value)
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
    <ChatE2eeDialog
      :recovery-code="chat.e2eeRecoveryCode ?? null"
      :request="chat.e2eeRecoveryRequest ?? null"
      :busy="chat.e2eeBusy ?? false"
      :error="chat.e2eeError ?? ''"
      :can-qr-unlock="true"
      @open-qr-unlock="openQrUnlock"
      @close="chat.closeE2eeRecoveryDialog()"
      @ack="chat.ackE2eeRecoveryCode()"
      @recover="
        async (code: string) => {
          if (await chat.recoverE2ee(code)) await chat.ensureE2eeRoom(roomId)
        }
      "
      @reset="
        async () => {
          if (await chat.resetE2eeIdentity()) await chat.ensureE2eeRoom(roomId)
        }
      "
    />
    <ChatE2eeQrUnlockDialog
      v-model="qrUnlockOpen"
      :start-pairing="chat.startE2eeQrUnlock"
      :poll-pairing="chat.pollE2eeQrUnlock"
      @unlocked="handleQrUnlocked"
    />
    <!-- Nieblokujące potwierdzenie: kopia zapieczętowana, więc kod nie jest potrzebny do odzysku. -->
    <QBanner
      v-if="chat.e2eeAutoProtectedNotice"
      class="q-ma-sm rounded-borders"
      data-testid="e2ee-auto-protected-notice"
    >
      <template #avatar>
        <QIcon name="mdi-shield-lock-outline" color="primary" />
      </template>
      Twoje wiadomości są chronione. Odzyskasz je automatycznie po zalogowaniu.
      <template #action>
        <QBtn
          flat
          no-caps
          label="OK"
          style="min-height: 44px"
          @click="chat.dismissE2eeAutoProtectedNotice()"
        />
      </template>
    </QBanner>
    <QBanner v-if="unsentText" class="q-ma-sm rounded-borders" data-testid="chat-unsent-banner">
      <template #avatar>
        <QIcon name="mdi-message-alert-outline" color="negative" />
      </template>
      <div class="utd-chat-unsent-text">{{ unsentText }}</div>
      <template #action>
        <QBtn
          flat
          no-caps
          :label="t('chat.unsentMessage.restore')"
          style="min-height: 44px"
          data-testid="chat-unsent-restore"
          @click="restoreUnsent"
        />
        <QBtn
          flat
          no-caps
          :label="t('chat.unsentMessage.discard')"
          style="min-height: 44px"
          data-testid="chat-unsent-discard"
          @click="discardUnsent"
        />
      </template>
    </QBanner>
    <ChatRoomPanel
      ref="panel"
      :room="room"
      :room-id="roomId"
      :messages="messages"
      :reactions-by-message="chat.reactionsByMessage || {}"
      :polls="chat.polls || {}"
      :votes-by-poll="chat.votesByPoll || {}"
      :pins="pins"
      :mention-groups="mentionGroups"
      :current-user-id="session.userId || ''"
      :is-staff="Boolean(session.isStaff) && !viewMode.isPreview"
      :can-publish-news="Boolean(session.isStaff) && !viewMode.isPreview"
      :can-manage-group="Boolean(session.isStaff) && !viewMode.isPreview"
      :read-only="viewMode.isPreview"
      :directory-items="chat.directory || []"
      :attendance-checks="chat.attendanceChecks || {}"
      :map-points="mapPoints"
      :muted="muted"
      :room-pref="roomPref"
      :existing-folders="existingFolders"
      :official-phone="officialPhone"
      :offline="false"
      :e2ee-state="chat.e2eeRoomState?.[roomId]"
      :e2ee-needs-recovery="chat.e2eeIdentity === 'needs_recovery'"
      :realtime-connected="chat.realtimeConnected ?? true"
      :loading="loading"
      :sending="sending"
      :send-error="sendError"
      :file-url-resolver="fileUrlResolver"
      :file-decryptor="fileDecryptor"
      @back="router.push({ name: 'admin-chat' })"
      @clear-error="sendError = ''"
      @send-text="handleSendText"
      @send-files="handleSendFiles"
      @toggle-reaction="(msgId, emoji) => chat.toggleReaction(msgId, emoji)"
      @vote-poll="(pollId, optId) => chat.votePoll(pollId, optId)"
      @create-poll="handleCreatePoll"
      @create-pin="handleCreatePin"
      @update-pin="handleUpdatePin"
      @delete-pin="(pinId) => chat.deletePin?.(roomId, pinId)"
      @delete-message="handleDeleteMessage"
      @create-mention-group="handleCreateMentionGroup"
      @delete-mention-group="handleDeleteMentionGroup"
      @toggle-mute="(val) => chat.toggleMute?.(roomId, val)"
      @update-room-pref="
        (p: { folder: string; color: ChatRoomColor | '' }) => chat.updateRoomPref?.(roomId, p)
      "
      @share-history="(name) => chat.shareHistory?.(roomId, name)"
      @create-attendance="handleCreateAttendance"
      @confirm-attendance="handleConfirmAttendance"
      @publish-news="handlePublishNews"
      @create-announcement="handleCreateAnnouncement"
      @add-group-members="handleAddGroupMembers"
      @open-map-point="router.push({ name: 'admin-map-points' })"
      @open-direct="handleOpenDirect"
      @e2ee-recover="chat.requestE2eeRecovery()"
      @e2ee-reset="chat.requestE2eeReset()"
    />
  </template>
</template>

<style scoped>
.utd-chat-unsent-text {
  white-space: pre-wrap;
}
</style>
