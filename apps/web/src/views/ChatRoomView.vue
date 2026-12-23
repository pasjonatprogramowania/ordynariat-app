<script setup lang="ts">
import { decryptAttachment } from '@ordynariat/api-client'
import type { ChatMessage, ChatPinExpiryPreset, ChatPinKind, ChatRoomColor } from '@ordynariat/shared'
import ChatE2eeDialog from '@ordynariat/ui/ChatE2eeDialog.vue'
import ChatE2eeQrUnlockDialog from '@ordynariat/ui/ChatE2eeQrUnlockDialog.vue'
import ChatRoomPanel from '@ordynariat/ui/ChatRoomPanel.vue'
import { createChatFileDecryptor } from '@ordynariat/ui/composables/useChatFileDecryptor'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { QBanner, QBtn, QIcon } from 'quasar'
import { useNetworkStatus } from '@/app/composables/useNetworkStatus'
import { notifyLater } from '@/app/notifyLater'
import { fileToWebP } from '@/features/chat/media'
import { useChatStore } from '@/stores/chat'
import { useGroupFeaturesStore } from '@/stores/groupFeatures'
import { useLibraryStore } from '@/stores/library'
import { sessionClient, useSessionStore } from '@/stores/session'
import {
  chatOffServerMessage,
  isChatOffError,
  isPilgrimageChatOffError,
  withOwnChatOffNotice,
} from '@/utils/chatAvailability'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const chat = useChatStore()
const groupFeatures = useGroupFeaturesStore()
const session = useSessionStore()
const library = useLibraryStore()
const { isOnline } = useNetworkStatus()

const sending = ref(false)
const sendError = ref('')
/** ADR-0117: czat wyłączony dla pielgrzymki - żadnych żądań ani komunikatów E2E. */
const chatDisabled = computed(() => groupFeatures.disabled.includes('chat'))
const qrUnlockOpen = ref(false)
const roomId = computed(() => String(route.params.roomId || ''))
const room = computed(() => chat.rooms.find((r) => r.id === roomId.value) ?? null)
const messages = computed(() => chat.messagesByRoom[roomId.value] || [])
const pins = computed(() => chat.pinsByRoom?.[roomId.value] || [])
/** ADR-0063: wyszukiwanie dociąga starsze strony; koniec historii zna store (odpowiedź serwera). */
const loadingOlder = ref(false)
const handleLoadOlder = async (): Promise<void> => {
  if (loadingOlder.value) return
  const rid = roomId.value
  loadingOlder.value = true
  try {
    const res = await chat.loadOlderMessages?.(rid)
    if (rid !== roomId.value) return
    if (res && !res.ok) {
      notifyLater({
        type: 'negative',
        message: 'Nie udało się pobrać wcześniejszych wiadomości. Spróbuj ponownie.',
      })
    }
  } finally {
    loadingOlder.value = false
  }
}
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
const isStaff = computed(() => {
  const u = session.user
  return u?.role === 'admin' || u?.role === 'opiekun' || Boolean(u?.guardianGroup) || Boolean(u?.isSuperadmin)
})

const mapPointItems = computed(() => (library.mapPoints || []).map((mp) => ({ id: mp.id, name: mp.name })))

const officialPhone = computed(() => (chat.officialPhoneForRoom ? chat.officialPhoneForRoom(room.value) : ''))

const loadExtra = () => {
  for (const m of messages.value) {
    if (m.type === 'poll' && m.poll) void chat.loadPoll?.(m.poll)
    if (m.id && !String(m.id).startsWith('tmp_')) void chat.loadReactions?.(m.id)
  }
}

const load = async () => {
  // ADR-0117: przy wyłączonym czacie żadnego żądania ani startu realtime.
  if (chatDisabled.value) return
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
  () => chat.activePilgrimageId,
  (nextId) => {
    if (nextId && !chat.rooms.length) {
      void load()
    }
  },
)

/** Rośnie po pobraniu tokenu plików: adresy jawnych załączników przeliczają się reaktywnie. */
const fileTokenVersion = ref(0)
const refreshFileToken = (): void => {
  void sessionClient.ensureFileToken().then(() => {
    fileTokenVersion.value++
  })
}

const fileUrlResolver = (msg: ChatMessage, name: string): string => {
  void fileTokenVersion.value
  try {
    return sessionClient.fileUrl('chat_messages', msg.id, name)
  } catch {
    return ''
  }
}

/** Załączniki E2E (ADR-0062): szyfrogram → `objectURL`, zwalniane po wyjściu z pokoju. */
const fileDecryptor = createChatFileDecryptor({
  fileUrl: fileUrlResolver,
  decrypt: decryptAttachment,
  beforeFetch: () => sessionClient.ensureFileToken(),
})
onBeforeUnmount(() => fileDecryptor.dispose())

/** Wspólne tworzenie wpisu w Aktualnościach (czat → Aktualności). */
const createNewsItem = async (payload: { title: string; body: string }): Promise<boolean> => {
  const pilgrimage = room.value?.pilgrimage
  if (!pilgrimage) {
    notifyLater({ type: 'warning', message: 'Brak aktywnej pielgrzymki.' })
    return false
  }
  try {
    const repos = await session.loadRepos()
    const result = await repos.news.create({
      pilgrimage,
      title: payload.title,
      body: payload.body,
      isPublished: true,
      publishedAt: new Date().toISOString(),
      authorName: session.user?.name?.trim() || 'Opiekun',
    })
    return result.ok
  } catch {
    return false
  }
}

/** Integracja czat → Aktualności: opiekun/organizator zapisuje wiadomość jako szkic. */
const handlePublishNews = async (payload: { title: string; body: string }): Promise<void> => {
  const ok = await createNewsItem(payload)
  notifyLater(
    ok
      ? { type: 'positive', message: 'Aktualność opublikowana.' }
      : { type: 'negative', message: 'Nie udało się zapisać aktualności.' },
  )
}

/**
 * Ogłoszenie dodawane z czatu: ta sama treść trafia do Aktualności
 * i jako automatyczna wiadomość w pokoju.
 */
const handleCreateAnnouncement = async (payload: { title: string; body: string }): Promise<void> => {
  const ok = await createNewsItem(payload)
  if (!ok) {
    notifyLater({ type: 'negative', message: 'Nie udało się dodać ogłoszenia.' })
    return
  }
  const text = payload.title ? `${payload.title}\n${payload.body}` : payload.body
  const sent = await withOwnChatOffNotice(() => chat.sendText(roomId.value, text))
  const chatOff = sent && !sent.ok ? chatOffSendMessage(sent.error) : ''
  notifyLater(
    sent && !sent.ok
      ? {
          type: 'warning',
          message: chatOff
            ? `Ogłoszenie dodane. ${chatOff}`
            : 'Ogłoszenie dodane, ale wiadomość na czacie nie została wysłana.',
        }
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
    notifyLater({
      type: 'negative',
      message:
        chatOffServerMessage(res.error) ||
        res.error?.message ||
        'Nie udało się utworzyć sprawdzenia obecności.',
    })
  } else if (res?.ok) {
    notifyLater({ type: 'positive', message: 'Utworzono sprawdzenie obecności.' })
  }
}

const handleConfirmAttendance = async (payload: { checkId: string; code: string }): Promise<void> => {
  const res = await chat.confirmAttendance?.(payload.checkId, payload.code)
  if (res && !res.ok) {
    notifyLater({
      type: 'negative',
      message: res.error?.message || 'Nie udało się potwierdzić obecności.',
    })
  } else if (res?.ok) {
    notifyLater({ type: 'positive', message: 'Obecność potwierdzona — oznaczono jako obecny.' })
  }
}

/** ADR-0063: usunięcie wiadomości (nagrobek) — potwierdzenie jest już w panelu. */
const handleDeleteMessage = async (messageId: string): Promise<void> => {
  const res = await chat.deleteMessage?.(messageId)
  if (res && !res.ok) notifyLater({ type: 'negative', message: 'Nie udało się usunąć wiadomości.' })
}

/** ADR-0063: grupy wzmianek (`@tag`) zarządzane przez sztab. */
const handleCreateMentionGroup = async (payload: { tag: string; members: string[] }): Promise<void> => {
  const res = await chat.createMentionGroup?.(roomId.value, payload)
  if (res && !res.ok) notifyLater({ type: 'negative', message: 'Nie udało się zapisać grupy wzmianek.' })
}

const handleDeleteMentionGroup = async (groupId: string): Promise<void> => {
  const res = await chat.deleteMentionGroup?.(roomId.value, groupId)
  if (res && !res.ok) notifyLater({ type: 'negative', message: 'Nie udało się usunąć grupy.' })
}

/**
 * ADR-0117: odmowa czatu to jedna spokojna informacja (pielgrzymka albo grupa),
 * nie ogólny „brak uprawnień”. Inne błędy wracają pustym tekstem.
 */
const chatOffSendMessage = (error: unknown): string => {
  if (!isChatOffError(error)) return ''
  return isPilgrimageChatOffError(error) ? t('chat.sendChatOff') : t('chat.sendChatOffGroup')
}

/** Pierwsza wysyłka i „Ponów": ten sam komunikat o błędzie (#763). */
const deliver = async (send: () => ReturnType<typeof chat.retryText>) => {
  sendError.value = ''
  const res = await withOwnChatOffNotice(send)
  if (!res || res.ok) return
  const chatOff = chatOffSendMessage(res.error)
  if (chatOff) notifyLater({ type: 'warning', message: chatOff })
  else sendError.value = res.error?.message || 'Nie udało się wysłać wiadomości.'
}

const handleSendText = async (payload: { body: string; replyTo?: string; mentions: string[] }) => {
  if (sending.value) return
  sending.value = true
  try {
    await deliver(() =>
      chat.sendText(roomId.value, payload.body, { replyTo: payload.replyTo, mentions: payload.mentions }),
    )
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
    const processedFiles: File[] = []
    for (const file of payload.files) {
      if (file.type.startsWith('image/') && !file.type.includes('svg') && !file.type.includes('gif')) {
        try {
          processedFiles.push(await fileToWebP(file))
        } catch {
          processedFiles.push(file)
        }
      } else {
        processedFiles.push(file)
      }
    }
    const res = await withOwnChatOffNotice(() =>
      chat.sendFiles(roomId.value, processedFiles, payload.kind, payload.body, {
        replyTo: payload.replyTo,
        mentions: payload.mentions,
      }),
    )
    if (res && !res.ok) {
      const chatOff = chatOffSendMessage(res.error)
      if (chatOff) notifyLater({ type: 'warning', message: chatOff })
      else sendError.value = res.error?.message || 'Nie udało się przesłać załącznika.'
    }
  } finally {
    sending.value = false
  }
}

const handleCreatePoll = async (payload: { question: string; options: string[]; multi: boolean }) => {
  sendError.value = ''
  const res = await withOwnChatOffNotice(
    async () => await chat.createPoll?.(roomId.value, payload.question, payload.options, payload.multi),
  )
  // Ankieta w kolejce wyjdzie sama i pokazuje ją pasek kolejki.
  if (!res || res.ok || ('queued' in res && res.queued)) return
  const chatOff = chatOffSendMessage(res.error)
  if (chatOff) notifyLater({ type: 'warning', message: chatOff })
  else sendError.value = res.error?.message || 'Nie udało się dodać ankiety.'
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
    void router.push({ name: 'chat-room', params: { roomId: dm.id } })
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
    v-if="!chatDisabled"
    v-model="qrUnlockOpen"
    :start-pairing="chat.startE2eeQrUnlock"
    :poll-pairing="chat.pollE2eeQrUnlock"
    @unlocked="handleQrUnlocked"
  />
  <!-- Panel nad czatem (App.vue): kopia zapieczętowana, więc kod nie jest potrzebny do odzysku. -->
  <Teleport v-if="chat.e2eeAutoProtectedNotice && !chatDisabled" defer to="#chat-notices">
    <QBanner class="q-ma-sm rounded-borders" data-testid="e2ee-auto-protected-notice">
      <template #avatar>
        <QIcon name="mdi-account-lock-outline" color="primary" />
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
  </Teleport>
  <ChatRoomPanel
    :room="room"
    :room-id="roomId"
    :messages="messages"
    :reactions-by-message="chat.reactionsByMessage || {}"
    :polls="chat.polls || {}"
    :votes-by-poll="chat.votesByPoll || {}"
    :pins="pins"
    :mention-groups="mentionGroups"
    :can-load-older="!chat.olderExhaustedByRoom?.[roomId] && isOnline"
    :loading-older="loadingOlder"
    :current-user-id="session.userId || ''"
    :is-staff="isStaff"
    :can-publish-news="isStaff"
    :directory-items="chat.directory || []"
    :attendance-checks="chat.attendanceChecks || {}"
    :map-points="mapPointItems"
    :muted="muted"
    :room-pref="roomPref"
    :existing-folders="existingFolders"
    :official-phone="officialPhone"
    :offline="!isOnline"
    :e2ee-state="chat.e2eeRoomState?.[roomId]"
    :e2ee-needs-recovery="chat.e2eeIdentity === 'needs_recovery'"
    :realtime-connected="chat.realtimeConnected ?? true"
    :loading="loading"
    :sending="sending"
    :send-error="sendError"
    :file-url-resolver="fileUrlResolver"
    :file-decryptor="fileDecryptor"
    @back="router.push({ name: 'chat' })"
    @clear-error="sendError = ''"
    @send-text="handleSendText"
    @send-files="handleSendFiles"
    @retry-message="(id) => deliver(() => chat.retryText(id))"
    @toggle-reaction="(msgId, emoji) => chat.toggleReaction(msgId, emoji)"
    @vote-poll="(pollId, optId) => chat.votePoll(pollId, optId)"
    @create-poll="handleCreatePoll"
    @create-pin="handleCreatePin"
    @update-pin="handleUpdatePin"
    @delete-pin="(pinId) => chat.deletePin?.(roomId, pinId)"
    @delete-message="handleDeleteMessage"
    @create-mention-group="handleCreateMentionGroup"
    @delete-mention-group="handleDeleteMentionGroup"
    @load-older="handleLoadOlder"
    @toggle-mute="(val) => chat.toggleMute?.(roomId, val)"
    @update-room-pref="(p: { folder: string; color: ChatRoomColor | '' }) => chat.updateRoomPref?.(roomId, p)"
    @share-history="(name) => chat.shareHistory?.(roomId, name)"
    @create-attendance="handleCreateAttendance"
    @confirm-attendance="handleConfirmAttendance"
    @publish-news="handlePublishNews"
    @create-announcement="handleCreateAnnouncement"
    @open-map-point="(id) => router.push({ name: 'mapa', query: { point: id } })"
    @open-direct="handleOpenDirect"
    @e2ee-recover="chat.requestE2eeRecovery()"
    @e2ee-reset="chat.requestE2eeReset()"
  />
</template>
