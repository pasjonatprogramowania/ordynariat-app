<script setup lang="ts">
import {
  CHAT_MAX_ATTACHMENT_BYTES,
  CHAT_MAX_ATTACHMENTS,
  type ChatDirectoryEntry,
  type ChatMentionGroup,
  type ChatMessage,
  type ChatPin,
  type ChatPinExpiryPreset,
  type ChatPinKind,
  type ChatPoll,
  type ChatPollVote,
  type ChatReaction,
  type ChatRoom,
  type ChatRoomColor,
  type ChatRoomPref,
  type ChatAttendanceCheck,
  type EncryptedFileMeta,
} from '@ordynariat/shared'
import {
  QBanner,
  QBtn,
  QBtnDropdown,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QChip,
  QDialog,
  QIcon,
  QInput,
  QItem,
  QItemLabel,
  QItemSection,
  QList,
  QMenu,
  QSpinner,
  QTab,
  QTabs,
} from 'quasar'
import { AnimatePresence, motion } from 'motion-v'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { isPreviewImage, type ChatFileDecryptor } from '../../composables/useChatFileDecryptor.js'
import { fadeSlideDownVariants } from '../../motion.js'
import {
  attachmentEntries,
  attachmentEntryKind,
  classifyAttachmentKind,
  determineMessageTypeForFiles,
  extractMentionsFromBody,
  searchMessages,
  formatChatTime,
  formatFileSize,
  getDirectPeerId,
  getRoomDisplayName,
  isPinActive,
  messageMentionsUser,
  parseBodySegments,
  parseChatDate,
  type ChatAttachmentKind,
} from '../../utils/chat.js'
import { useClipboard } from '../../composables/useClipboard.js'
import ChatAnnouncementDialog from './ChatAnnouncementDialog.vue'
import ChatAttendanceCard from './ChatAttendanceCard.vue'
import ChatAttendanceDialog from './ChatAttendanceDialog.vue'
import ChatGroupMembersDialog from './ChatGroupMembersDialog.vue'
import UserAvatar from '../UserAvatar.vue'
import ChatAttachmentList from './ChatAttachmentList.vue'
import ChatMessageActionsBar from './ChatMessageActionsBar.vue'
import ChatPinBanner from './ChatPinBanner.vue'
import ChatPinsManageDialog from './ChatPinsManageDialog.vue'
import ChatPollCard from './ChatPollCard.vue'
import ChatPublishNewsDialog from './ChatPublishNewsDialog.vue'
import ChatRoomInfoDialog from './ChatRoomInfoDialog.vue'
import ChatRoomPrefsDialog from './ChatRoomPrefsDialog.vue'
import { useChatText } from './useChatText.js'

const quickEmoji = ['👍', '❤️', '😂', '🙏', '🔥'] as const
const LONG_PRESS_MS = 450
const MOVE_CANCEL_PX = 10

const props = withDefaults(
  defineProps<{
    room?: ChatRoom | null
    roomId: string
    /** `_state` mają tylko wiadomości z tego telefonu, których serwer jeszcze nie potwierdził (#763). */
    messages: Array<ChatMessage & { _state?: 'sending' | 'sent' | 'queued' | 'failed' }>
    reactionsByMessage: Record<string, ChatReaction[]>
    polls: Record<string, ChatPoll>
    votesByPoll: Record<string, ChatPollVote[]>
    pins?: ChatPin[]
    currentUserId: string
    isStaff?: boolean
    /** Sztab może zapisać wiadomość jako szkic aktualności (integracja czat → Aktualności). */
    canPublishNews?: boolean
    /** Admin może ręcznie dopisywać osoby do grupy pokoju (ADR-0042: opiekun read-only). */
    canManageGroup?: boolean
    directoryItems?: ChatDirectoryEntry[]
    /** ADR-0063: grupy wzmianek pokoju (`@tag`). */
    mentionGroups?: ChatMentionGroup[]
    /** ADR-0063: czy są starsze strony do dociągnięcia (wyszukiwanie we wcześniejszych). */
    canLoadOlder?: boolean
    loadingOlder?: boolean
    attendanceChecks?: Record<string, ChatAttendanceCheck>
    mapPoints?: Array<{ id: string; name: string }>
    muted?: boolean
    roomPref?: ChatRoomPref | null
    existingFolders?: string[]
    offline?: boolean
    realtimeConnected?: boolean
    /** Stan kluczy E2E pokoju (ADR-0060); brak = pokój bez wskaźnika. */
    e2eeState?: 'ready' | 'waiting' | 'offline_no_key' | 'no_access'
    /** Brak tożsamości E2E na tym urządzeniu (np. nowe urządzenie) — pasek przywracania zamiast samego „czekam na klucz". */
    e2eeNeedsRecovery?: boolean
    loading?: boolean
    sending?: boolean
    sendError?: string
    showBackButton?: boolean
    /** Tryb tylko do odczytu (np. opiekun): brak reakcji, odpowiedzi i wysyłania. */
    readOnly?: boolean
    fileUrlResolver: (msg: ChatMessage, filename: string) => string
    /** Załączniki E2E (ADR-0062): odszyfrowanie do `objectURL`; brak = tylko jawne załączniki. */
    fileDecryptor?: ChatFileDecryptor
  }>(),
  {
    room: null,
    pins: () => [],
    isStaff: false,
    canPublishNews: false,
    canManageGroup: false,
    directoryItems: () => [],
    mentionGroups: () => [],
    canLoadOlder: false,
    loadingOlder: false,
    attendanceChecks: () => ({}),
    mapPoints: () => [],
    muted: false,
    roomPref: null,
    existingFolders: () => [],
    offline: false,
    realtimeConnected: true,
    e2eeState: undefined,
    e2eeNeedsRecovery: false,
    fileDecryptor: undefined,
    loading: false,
    sending: false,
    sendError: '',
    showBackButton: true,
    readOnly: false,
  },
)

const emit = defineEmits<{
  (e: 'back'): void
  (e: 'clearError'): void
  (e: 'sendText', payload: { body: string; replyTo?: string; mentions: string[] }): void
  (
    e: 'sendFiles',
    payload: {
      files: File[]
      kind: 'image' | 'video' | 'audio' | 'file'
      body: string
      replyTo?: string
      mentions: string[]
    },
  ): void
  /** „Ponów" przy wiadomości, której nie udało się wysłać (#763). */
  (e: 'retryMessage', messageId: string): void
  (e: 'toggleReaction', messageId: string, emoji: string): void
  (e: 'votePoll', pollId: string, optionId: string): void
  (e: 'createPoll', payload: { question: string; options: string[]; multi: boolean }): void
  (
    e: 'createPin',
    payload: {
      kind: ChatPinKind
      title: string
      body: string
      expiresPreset: ChatPinExpiryPreset
      eventAt?: string
      mapPoint?: string
      message?: string
    },
  ): void
  (
    e: 'updatePin',
    payload: {
      pinId: string
      kind: ChatPinKind
      title: string
      body: string
      expiresPreset: ChatPinExpiryPreset
      eventAt?: string
      mapPoint?: string
    },
  ): void
  (e: 'deletePin', pinId: string): void
  (e: 'toggleMute', muted: boolean): void
  (e: 'updateRoomPref', payload: { folder: string; color: ChatRoomColor | '' }): void
  (e: 'shareHistory', recipientName?: string): void
  (e: 'createAttendance', payload: { title: string; deadline: string; userIds: string[] }): void
  (e: 'confirmAttendance', payload: { checkId: string; code: string }): void
  (e: 'publishNews', payload: { title: string; body: string }): void
  /** Ogłoszenie w czacie: ta sama treść trafia do Aktualności i jako wiadomość. */
  (e: 'createAnnouncement', payload: { title: string; body: string }): void
  /** Dopisanie osób z pielgrzymki do grupy pokoju (ADR-0053). */
  (e: 'addGroupMembers', userIds: string[]): void
  (e: 'openMapPoint', mapPointId: string): void
  (e: 'openDirect', userId: string): void
  /** ADR-0063: usunięcie wiadomości (nagrobek) po potwierdzeniu. */
  (e: 'deleteMessage', messageId: string): void
  (e: 'createMentionGroup', payload: { tag: string; members: string[] }): void
  (e: 'deleteMentionGroup', groupId: string): void
  /** ADR-0063: wyszukiwanie prosi o starszą stronę wiadomości. */
  (e: 'loadOlder'): void
  /** Użytkownik chce przywrócić historię kodem odzyskiwania (pasek needs_recovery). */
  (e: 'e2eeRecover'): void
  /** Użytkownik chce zacząć od nowa, bez kodu (potwierdzenie w dialogu). */
  (e: 'e2eeReset'): void
}>()

const { t } = useChatText()
const tab = ref<'messages' | 'media' | 'files' | 'links'>('messages')
const draft = ref('')
const pendingFiles = ref<File[]>([])
const localError = ref('')
const dragActive = ref(false)
/** Uid rozmówcy w DM: awatar w nagłówku (issue #370). */
const dmPeerId = computed(() => getDirectPeerId(props.room, props.currentUserId))
const explicitMentionIds = ref<string[]>([])
const replyTarget = ref<ChatMessage | null>(null)
const activePickerId = ref<string | null>(null)
/** Wiadomość, dla której otwarty jest pasek akcji na dole czatu. */
const actionsForId = ref<string | null>(null)
const copiedId = ref<string | null>(null)
const highlightedMessageId = ref<string | null>(null)
const expandedSystemIds = ref<Record<string, boolean>>({})
const showInfo = ref(false)
const showPollDialog = ref(false)
const showMentionGroups = ref(false)
const showSearch = ref(false)
const searchQuery = ref<string | null>('')
const searchResults = computed(() => searchMessages(props.messages, searchQuery.value || '').slice(0, 50))
const openSearchResult = (messageId: string) => {
  showSearch.value = false
  searchQuery.value = ''
  scrollToMessage(messageId)
}
const groupTagDraft = ref('')
const groupMembersDraft = ref<string[]>([])
/** Etykietę z klawiatury sprowadzamy do tagu `[a-z0-9-]` (bez polskich znaków i spacji). */
const normalizedGroupTag = computed(() =>
  groupTagDraft.value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ł/g, 'l')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24),
)
const canSaveMentionGroup = computed(
  () => normalizedGroupTag.value.length >= 2 && groupMembersDraft.value.length > 0,
)
const toggleGroupMember = (userId: string): void => {
  groupMembersDraft.value = groupMembersDraft.value.includes(userId)
    ? groupMembersDraft.value.filter((id) => id !== userId)
    : [...groupMembersDraft.value, userId]
}
const saveMentionGroup = (): void => {
  if (!canSaveMentionGroup.value) return
  emit('createMentionGroup', { tag: normalizedGroupTag.value, members: groupMembersDraft.value })
  groupTagDraft.value = ''
  groupMembersDraft.value = []
}
const showAttendanceDialog = ref(false)
const showAnnouncementDialog = ref(false)
const showPinsManage = ref(false)
const showPrefsDialog = ref(false)
const editingPin = ref<ChatPin | null>(null)
const announcementNewsOpen = ref(false)
const groupMembersOpen = ref(false)
const pinDialogDefaults = ref<{ kind: ChatPinKind; messageId: string; body: string }>({
  kind: 'announcement',
  messageId: '',
  body: '',
})
const scrollContainer = ref<HTMLElement | null>(null)
/** Picker reakcji przy górnej krawędzi listy flipuje pod bąbelek — overflow kontenera scrolla przycinał przyciski nad bąbelkiem. */
const pickerBelow = ref(false)
/** Minimalne miejsce nad bąbelkiem, gdy wysokości pickera nie da się zmierzyć (jeden rząd 44 px + odstępy). */
const PICKER_MIN_SPACE_PX = 60
/** Odstęp pickera od bąbelka (`margin-bottom` w `.chat-reaction-picker`). */
const PICKER_GAP_PX = 4
/**
 * Picker nad bąbelkiem tylko wtedy, gdy mieści się w widocznej części listy (#371): miejsce liczymy
 * z rzeczywistej wysokości pickera (na wąskim ekranie zawija się do dwóch rzędów), nie ze stałej.
 */
const updatePickerPlacement = (): void => {
  const msgId = activePickerId.value
  const root = scrollContainer.value
  const bubble = msgId ? root?.querySelector<HTMLElement>(`[data-testid="chat-msg-${msgId}"]`) : null
  if (!root || !bubble) {
    pickerBelow.value = false
    return
  }
  const picker = bubble.querySelector<HTMLElement>('[data-testid="reaction-picker"]')
  const needed = Math.max(PICKER_MIN_SPACE_PX, (picker?.offsetHeight ?? 0) + PICKER_GAP_PX)
  pickerBelow.value = bubble.getBoundingClientRect().top - root.getBoundingClientRect().top < needed
}
watch(activePickerId, (msgId) => {
  if (!msgId) {
    pickerBelow.value = false
    return
  }
  void nextTick(updatePickerPlacement)
})
/** Przewijanie przy otwartym pickerze (np. trwające płynne przewijanie do cytatu) zmienia miejsce nad bąbelkiem. */
const onMessagesScroll = (): void => {
  measureNearBottom()
  if (activePickerId.value) updatePickerPlacement()
}
const fileInput = ref<HTMLInputElement | null>(null)

// Formularz ankiety
let nextPollOptionId = 1
const createPollOption = (text = '') => ({ id: nextPollOptionId++, text })
const pollQuestion = ref('')
const pollOptions = ref([createPollOption(), createPollOption()])
const pollMulti = ref(false)

// Long-press i swipe-right (obsługuje dotyk i wskaźnik)
const SWIPE_REPLY_THRESHOLD_PX = 48
const SWIPE_MAX_VERTICAL_PX = 36

let pressTimer: ReturnType<typeof setTimeout> | null = null
let pressStartX = 0
let pressStartY = 0
let suppressClickMessageId: string | null = null
let activePressMessageId: string | null = null
let pressPointerId: number | null = null
let pressTouchId: number | null = null
let pressFromTouch = false
const swipeMsgId = ref<string | null>(null)
const swipeOffsetPx = ref(0)
let swipeRejected = false

const cancelLongPress = () => {
  if (pressTimer !== null) {
    clearTimeout(pressTimer)
    pressTimer = null
  }
  activePressMessageId = null
  pressPointerId = null
  pressTouchId = null
  pressFromTouch = false
}

const resetSwipe = () => {
  swipeMsgId.value = null
  swipeOffsetPx.value = 0
  swipeRejected = false
}

onBeforeUnmount(() => {
  cancelLongPress()
  resetSwipe()
})

const startLongPress = (
  msgId: string,
  x: number,
  y: number,
  source: { pointerId: number | null; touchId: number | null; touch: boolean },
) => {
  if (props.readOnly) return
  if (props.messages.find((m) => m.id === msgId)?.deletedAt) return
  cancelLongPress()
  activePressMessageId = msgId
  pressPointerId = source.pointerId
  pressTouchId = source.touchId
  pressFromTouch = source.touch
  pressStartX = x
  pressStartY = y
  swipeMsgId.value = msgId
  swipeOffsetPx.value = 0
  swipeRejected = false
  pressTimer = setTimeout(() => {
    pressTimer = null
    activePressMessageId = null
    suppressClickMessageId = msgId
    resetSwipe()
    activePickerId.value = msgId
    // Dłuższe przytrzymanie na telefonie = 3 kropki: emoji nad wiadomością
    // i pasek akcji na dole czatu.
    actionsForId.value = msgId
  }, LONG_PRESS_MS)
}

const updateGestureMove = (x: number, y: number) => {
  const dx = x - pressStartX
  const dy = y - pressStartY
  if (pressTimer !== null && Math.hypot(dx, dy) > MOVE_CANCEL_PX) {
    cancelLongPress()
  }
  if (!swipeMsgId.value || swipeRejected) return
  if (Math.abs(dy) > SWIPE_MAX_VERTICAL_PX || dx < -12) {
    swipeRejected = true
    swipeOffsetPx.value = 0
    return
  }
  if (dx > 6) {
    swipeOffsetPx.value = Math.min(64, dx)
  }
}

const finishGesture = (m: ChatMessage) => {
  cancelLongPress()
  if (
    !m.deletedAt &&
    swipeMsgId.value === m.id &&
    !swipeRejected &&
    swipeOffsetPx.value >= SWIPE_REPLY_THRESHOLD_PX
  ) {
    suppressClickMessageId = m.id
    startReply(m)
  }
  resetSwipe()
}

const cancelGesture = () => {
  cancelLongPress()
  resetSwipe()
}

/**
 * Ruch innego wskaźnika (np. myszy nad przewijaną listą w WebKit) nie może anulować
 * długiego przytrzymania palcem — liczy się tylko wskaźnik, który rozpoczął gest.
 */
const isForeignPointer = (ev: PointerEvent): boolean => {
  if (ev.pointerType === 'mouse' && pressFromTouch) return true
  return pressPointerId !== null && ev.pointerId !== pressPointerId
}
const onPointerDown = (m: ChatMessage, ev: PointerEvent) => {
  startLongPress(m.id, ev.clientX, ev.clientY, {
    pointerId: typeof ev.pointerId === 'number' ? ev.pointerId : null,
    touchId: null,
    touch: ev.pointerType === 'touch',
  })
}
const onPointerMove = (ev: PointerEvent) => {
  if (isForeignPointer(ev)) return
  updateGestureMove(ev.clientX, ev.clientY)
}
const onPointerUp = (m: ChatMessage, ev: PointerEvent) => {
  if (isForeignPointer(ev)) return
  finishGesture(m)
}
const onPointerCancel = (ev: PointerEvent) => {
  if (isForeignPointer(ev)) return
  cancelGesture()
}
const onTouchStart = (m: ChatMessage, ev: TouchEvent) => {
  const touch = ev.touches[0]
  if (!touch) return
  // Safari po pointerdown wysyła też touchstart dla tego samego dotyku — nie resetujemy licznika.
  if (pressTimer !== null && pressFromTouch && pressTouchId === null) return
  startLongPress(m.id, touch.clientX, touch.clientY, {
    pointerId: null,
    touchId: typeof touch.identifier === 'number' ? touch.identifier : null,
    touch: true,
  })
}
const onTouchMove = (ev: TouchEvent) => {
  const touch = ev.touches[0]
  if (!touch) return
  if (pressTouchId !== null && touch.identifier !== pressTouchId) return
  updateGestureMove(touch.clientX, touch.clientY)
}
const onTouchEnd = (m: ChatMessage, ev: TouchEvent) => {
  if (
    pressTouchId !== null &&
    ev.changedTouches &&
    !Array.from(ev.changedTouches).some((touch) => touch.identifier === pressTouchId)
  ) {
    return
  }
  finishGesture(m)
}

const togglePicker = (msgId: string) => {
  if (props.readOnly) return
  activePickerId.value = activePickerId.value === msgId ? null : msgId
}

/** Pasek akcji na dole czatu - otwierany 3 kropkami lub dłuższym przytrzymaniem. */
const toggleActions = (msgId: string): void => {
  actionsForId.value = actionsForId.value === msgId ? null : msgId
}

/** 3 kropki: emoji nad wiadomością + pasek akcji na dole czatu. */
const toggleMessageActions = (msgId: string): void => {
  if (props.readOnly) return
  togglePicker(msgId)
  toggleActions(msgId)
}

const actionsMessage = computed(() => {
  const found = props.messages.find((m) => m.id === actionsForId.value)
  return found && !found.deletedAt ? found : null
})

const onBubbleClick = (msgId: string, ev?: Event) => {
  if (suppressClickMessageId === msgId) {
    suppressClickMessageId = null
    return
  }
  if (activePressMessageId === msgId) {
    cancelLongPress()
  }
  const target = ev?.target
  // Kliknięcie w link, przycisk lub odtwarzacz wewnątrz bąbelka musi dotrzeć do dokumentu (m.in. obsługa linków w Cordovie).
  if (target instanceof Element && target.closest('a, button, audio, video, input, textarea')) {
    return
  }
  if (props.readOnly) return
  ev?.stopPropagation()
  togglePicker(msgId)
}

const onPickReaction = (msgId: string, emoji: string) => {
  if (props.readOnly) return
  emit('toggleReaction', msgId, emoji)
  activePickerId.value = null
}

const handleVotePoll = (pollId: string, optionId: string) => {
  if (!props.readOnly) emit('votePoll', pollId, optionId)
}
const handleConfirmAttendance = (payload: { checkId: string; code: string }) => {
  if (!props.readOnly) emit('confirmAttendance', payload)
}
const handleToggleReaction = (msgId: string, emoji: string) => {
  if (!props.readOnly) emit('toggleReaction', msgId, emoji)
}

const displayRoomName = computed(() =>
  props.room
    ? getRoomDisplayName(props.room, props.currentUserId, t('chat.title', 'Czat'))
    : t('chat.title', 'Czat'),
)

const isOnline = computed(() => props.realtimeConnected && !props.offline)

const DISMISSED_PINS_KEY = 'ordynariat:chat:dismissed-pins'
const LAST_SEEN_PREFIX = 'ordynariat:chat:last-seen:'

const readDismissedPins = (): string[] => {
  try {
    const raw = localStorage.getItem(DISMISSED_PINS_KEY)
    return raw ? (JSON.parse(raw) as string[]) : []
  } catch {
    return []
  }
}
const dismissedPinIds = ref<string[]>(readDismissedPins())

const activePins = computed(() =>
  props.pins.filter((p) => isPinActive(p) && !dismissedPinIds.value.includes(p.id)),
)

const dismissPin = (pinId: string): void => {
  if (!pinId || dismissedPinIds.value.includes(pinId)) return
  dismissedPinIds.value = [...dismissedPinIds.value, pinId]
  try {
    localStorage.setItem(DISMISSED_PINS_KEY, JSON.stringify(dismissedPinIds.value))
  } catch {
    /* ignore */
  }
}

/** Znacznik "nowe wiadomości" od ostatniej wizyty w pokoju. */
const lastSeenAt = ref(0)
watch(
  () => props.roomId,
  (id) => {
    try {
      lastSeenAt.value = Number(localStorage.getItem(LAST_SEEN_PREFIX + id)) || 0
    } catch {
      lastSeenAt.value = 0
    }
  },
  { immediate: true },
)

const firstUnreadIndex = computed(() => {
  if (!lastSeenAt.value) return -1
  return props.messages.findIndex((m) => {
    if (m.type === 'system' || !m.created) return false
    const parsed = parseChatDate(m.created)
    return parsed ? parsed.getTime() > lastSeenAt.value : false
  })
})

onBeforeUnmount(() => {
  try {
    localStorage.setItem(LAST_SEEN_PREFIX + props.roomId, String(Date.now()))
  } catch {
    /* ignore */
  }
})

const isMine = (m: ChatMessage) => m.author === props.currentUserId

/** ADR-0063: autor zawsze; sztab (admin/opiekun) poza DM. Wiadomości systemowych nie usuwamy. */
const canDeleteMessage = (m: ChatMessage): boolean =>
  !m.deletedAt &&
  !m.id.startsWith('tmp_') &&
  m.type !== 'system' &&
  !m.systemKind &&
  (isMine(m) || (!!props.isStaff && props.room?.roomType !== 'direct'))

const deleteConfirmId = ref<string | null>(null)
const askDeleteMessage = (m: ChatMessage): void => {
  deleteConfirmId.value = m.id
  actionsForId.value = null
  activePickerId.value = null
}
const confirmDeleteMessage = (): void => {
  if (deleteConfirmId.value) emit('deleteMessage', deleteConfirmId.value)
  deleteConfirmId.value = null
}

/** Cytat odpowiedzi: usunięty rodzic nie zdradza starej treści (także z `replyPreview`). */
const replyQuoteText = (m: ChatMessage): string => {
  const parent = messageMap.value.get(m.replyTo || '')
  if (parent?.deletedAt) return t('chat.delete.tombstone', 'Wiadomość usunięta')
  return m.replyPreview || parent?.body || '…'
}

const showAuthor = (m: ChatMessage, idx: number): boolean => {
  if (isMine(m) || m.type === 'system') return false
  if (props.room?.roomType === 'direct') return false
  if (idx === 0) return true
  const prev = props.messages[idx - 1]
  return !prev || prev.type === 'system' || prev.author !== m.author
}

const canUnpin = (pin: ChatPin) => props.isStaff || pin.author === props.currentUserId

const messageMap = computed(() => {
  const map = new Map<string, ChatMessage>()
  for (const m of props.messages) {
    map.set(m.id, m)
  }
  return map
})

const pollUserNames = computed(() => {
  const map: Record<string, string> = {}
  for (const entry of props.directoryItems) map[entry.userId] = entry.displayName
  for (const m of props.messages) map[m.author] = m.authorName
  return map
})

const messageAuthors = computed(() => {
  const map = new Map<string, string>()
  for (const m of props.messages) {
    if (m.author && m.authorName) map.set(m.author, m.authorName)
  }
  return [...map.entries()].map(([userId, displayName]) => ({ userId, displayName }))
})

const pollEntry = (m: ChatMessage): ChatPoll[] => {
  if (m.type !== 'poll' || !m.poll) return []
  const p = props.polls[m.poll]
  return p ? [p] : []
}

const groupedReactions = (msgId: string) => {
  const list = props.reactionsByMessage[msgId] || []
  const counts = new Map<string, { emoji: string; count: number; mine: boolean }>()
  for (const r of list) {
    const entry = counts.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false }
    entry.count += 1
    if (r.user === props.currentUserId) entry.mine = true
    counts.set(r.emoji, entry)
  }
  return Array.from(counts.values())
}

const mediaKind = (file: string): ChatAttachmentKind | null => {
  const name = String(file).toLowerCase()
  if (/\.(png|jpe?g|webp|gif|svg|bmp|avif|ico)$/.test(name)) return 'image'
  if (/\.(mp4|mov|m4v|mkv|avi|ogv|webm)$/.test(name)) return 'video'
  return null
}

const allResolvedAttachments = computed(() => {
  const list: Array<{
    message: ChatMessage
    file: string
    url: string
    kind: ChatAttachmentKind
    meta?: EncryptedFileMeta
  }> = []
  for (const m of props.messages) {
    const decryptor = props.fileDecryptor
    // Zakładka Media: zdjęcia E2E z miniatury (kafelki), reszta z pełnego pliku.
    const preview = decryptor && {
      url: (msg: ChatMessage, meta: EncryptedFileMeta) =>
        isPreviewImage(meta) ? decryptor.thumbUrl(msg, meta) : decryptor.url(msg, meta),
    }
    for (const entry of attachmentEntries(m, props.fileUrlResolver, preview || undefined)) {
      if (!entry.url) continue
      list.push({
        message: m,
        file: entry.file,
        url: entry.url,
        kind: entry.meta
          ? attachmentEntryKind(entry)
          : (mediaKind(entry.file) ?? attachmentEntryKind(entry, m.type)),
        meta: entry.meta,
      })
    }
  }
  return list
})

const mediaAttachments = computed(() =>
  allResolvedAttachments.value.filter((item) => item.kind === 'image' || item.kind === 'video'),
)
const fileAttachments = computed(() =>
  allResolvedAttachments.value.filter(
    (item) => item.kind === 'image' || item.kind === 'pdf' || item.kind === 'audio' || item.kind === 'file',
  ),
)
const linkItems = computed(() => {
  const items: Array<{ id: string; url: string; author: string; time: string }> = []
  for (const m of props.messages) {
    for (const url of m.linkUrls || []) {
      items.push({
        id: `${m.id}-${url}`,
        url,
        author: m.authorName,
        time: formatChatTime(m.created, true),
      })
    }
  }
  return items
})

const scrollToBottom = async () => {
  await nextTick()
  const el = scrollContainer.value
  if (el) el.scrollTop = el.scrollHeight
}

/** Odległość od dołu, przy której nowa wiadomość jeszcze podąża za czytelnikiem. */
const NEAR_BOTTOM_PX = 120
const nearBottom = ref(true)
const measureNearBottom = (): void => {
  const el = scrollContainer.value
  if (!el) return
  nearBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX
}

/** Baner nad czatem albo klawiatura zmniejsza listę: kto był na jej dole, dalej widzi ostatnią wiadomość. */
watch(scrollContainer, (el, _previous, onCleanup) => {
  if (!el || typeof ResizeObserver === 'undefined') return
  let height = el.clientHeight
  const observer = new ResizeObserver(() => {
    const wasNearBottom = el.scrollHeight - el.scrollTop - height <= NEAR_BOTTOM_PX
    height = el.clientHeight
    if (wasNearBottom) el.scrollTop = el.scrollHeight
  })
  observer.observe(el)
  onCleanup(() => observer.disconnect())
})

/**
 * Przewijanie tylko tam, gdzie czytelnik tego oczekuje: zmiana pokoju, pierwsze wczytanie,
 * własna wysłana wiadomość albo nowa wiadomość przy dolnej krawędzi listy. Podmiana listy
 * o tej samej treści (dociąg, odświeżenie) nie rusza pozycji czytającego starsze wiadomości.
 */
let shownRoomId = ''
/** Migawka listy: identyfikatory po kolei. Store zmienia tablicę w miejscu, więc referencja nie wystarcza. */
let shownIds = ''
watch(
  () => [props.roomId, props.messages.map((m) => m.id).join('\n')] as const,
  ([roomId, ids]) => {
    const roomChanged = roomId !== shownRoomId
    const previousIds = shownIds
    shownRoomId = roomId
    shownIds = ids
    if (tab.value !== 'messages') return
    if (roomChanged) {
      nearBottom.value = true
      void scrollToBottom()
      return
    }
    if (ids === previousIds) return
    measureNearBottom()
    const last = props.messages[props.messages.length - 1]
    const previousIdList = previousIds ? previousIds.split('\n') : []
    const previousLastId = previousIdList.at(-1)
    // Własna wiadomość liczy się jako wysłana tylko wtedy, gdy jest naprawdę nowa: podmiana
    // `tmp_` na identyfikator serwera i usunięcie cudzej ostatniej wiadomości nie przewijają.
    const previousLastStillListed =
      previousLastId === undefined || props.messages.some((m) => m.id === previousLastId)
    const ownSent =
      !!last &&
      last.author === props.currentUserId &&
      !previousIdList.includes(last.id) &&
      previousLastStillListed
    if (ownSent || nearBottom.value) void scrollToBottom()
  },
  { immediate: true },
)

const scrollToMessage = (messageId: string) => {
  tab.value = 'messages'
  activePickerId.value = null
  highlightedMessageId.value = messageId
  void nextTick(() => {
    const root = scrollContainer.value
    const target = root?.querySelector(`[data-testid="chat-msg-${messageId}"]`)
    if (target instanceof HTMLElement && typeof target.scrollIntoView === 'function') {
      const reduce =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' })
    }
  })
  setTimeout(() => {
    if (highlightedMessageId.value === messageId) {
      highlightedMessageId.value = null
    }
  }, 1800)
}

/**
 * Publikacja wiadomosci jako aktualnosci idzie przez potwierdzenie:
 * sztab widzi tresc, moze ja poprawic i dopiero potem potwierdza.
 */
const publishDialogOpen = ref(false)
const publishDraft = ref({ title: '', body: '' })

const openPublishNews = (m: ChatMessage): void => {
  const body = m.body.trim()
  if (!body) return
  activePickerId.value = null
  actionsForId.value = null
  const firstLine = body.split('\n')[0]?.trim() || body
  publishDraft.value = { title: firstLine.slice(0, 200), body }
  publishDialogOpen.value = true
}

const confirmPublishNews = (payload: { title: string; body: string }): void => {
  emit('publishNews', payload)
}

const { copy: copyToClipboard } = useClipboard()

const copyMessage = async (m: ChatMessage): Promise<void> => {
  activePickerId.value = null
  actionsForId.value = null
  const ok = await copyToClipboard(m.body)
  if (!ok) return
  copiedId.value = m.id
  window.setTimeout(() => {
    if (copiedId.value === m.id) copiedId.value = null
  }, 1500)
}

const startReply = (m: ChatMessage) => {
  if (props.readOnly) return
  replyTarget.value = m
  activePickerId.value = null
  actionsForId.value = null
}

/**
 * Osoby do sprawdzenia obecności: tylko członkowie grupy pokoju.
 * Backend odrzuca osoby spoza grupy (`no_valid_users`) i wymaga rekordu
 * `participants`. Katalog zawiera też sztab (opiekunów) bez tego rekordu —
 * pokazywanie go prowadzi do nieudanego zapisu przy zaznaczeniu samej kadry.
 */
const attendancePeople = computed(() => {
  const groupId = props.room?.group || ''
  return props.directoryItems.filter((entry) => (!groupId || entry.groupId === groupId) && !entry.isStaff)
})

/** userId osób już będących w grupie pokoju — pre-markowanie przy dopisywaniu. */
const groupMemberIds = computed(() => {
  const groupId = props.room?.group || ''
  if (!groupId) return []
  return props.directoryItems.filter((entry) => entry.groupId === groupId).map((entry) => entry.userId)
})

const onGroupMembersSave = (userIds: string[]): void => {
  groupMembersOpen.value = false
  emit('addGroupMembers', userIds)
}

const openAnnouncementDialog = () => {
  announcementNewsOpen.value = true
}

const openPinForMessage = (m: ChatMessage) => {
  activePickerId.value = null
  actionsForId.value = null
  editingPin.value = null
  // Przypięcia są jawne dla serwera: treść zaszyfrowanej wiadomości wpisuje sam użytkownik (ADR-0060).
  pinDialogDefaults.value = { kind: 'pin', messageId: m.id, body: m.ciphertext ? '' : m.body }
  showAnnouncementDialog.value = true
}

const openCreatePinFromManager = () => {
  showPinsManage.value = false
  editingPin.value = null
  pinDialogDefaults.value = { kind: 'announcement', messageId: '', body: '' }
  showAnnouncementDialog.value = true
}

const openEditPinFromManager = (pin: ChatPin) => {
  showPinsManage.value = false
  editingPin.value = pin
  showAnnouncementDialog.value = true
}

// Autocomplete @wzmianek
const mentionMatch = computed(() => /(?:^|\s)@([\p{L}\p{N}_.-]*)$/u.exec(draft.value))
const mentionQuery = computed(() => (mentionMatch.value ? (mentionMatch.value[1] ?? '').toLowerCase() : null))

const mentionCandidates = computed(() => {
  if (mentionQuery.value === null) return []
  const q = mentionQuery.value
  const list: Array<{ userId: string; displayName: string; roleLabel: string }> = []
  const allMatch = 'all'.startsWith(q) || 'wszyscy'.startsWith(q) || !q
  if (allMatch) {
    list.push({
      userId: 'all',
      displayName: 'all',
      roleLabel: t('chat.mentions.allLabel', 'Powiadom wszystkich w pokoju'),
    })
  }
  for (const g of props.mentionGroups) {
    if (!q || g.tag.includes(q)) {
      list.push({
        userId: `group:${g.tag}`,
        displayName: g.tag,
        roleLabel: t('chat.mentions.groupLabel', 'Grupa · {count} os.', { count: g.members.length }),
      })
    }
  }
  for (const entry of props.directoryItems) {
    if (entry.userId === props.currentUserId) continue
    if (!q || entry.displayName.toLowerCase().includes(q)) {
      list.push({
        userId: entry.userId,
        displayName: entry.displayName,
        roleLabel: entry.roleLabel,
      })
    }
    if (list.length >= 6) break
  }
  return list
})

const insertMention = (candidate: { userId: string; displayName: string }) => {
  const token = `@${candidate.displayName} `
  draft.value = draft.value.replace(/@([\p{L}\p{N}_.-]*)$/u, token)
  // Grupa rozwija się z treści (`@tag`), więc nie trafia do jawnych identyfikatorów.
  if (!candidate.userId.startsWith('group:') && !explicitMentionIds.value.includes(candidate.userId)) {
    explicitMentionIds.value.push(candidate.userId)
  }
}

const activeComposerError = computed(() => localError.value || props.sendError)

const clearComposerError = () => {
  localError.value = ''
  emit('clearError')
}

const pendingFileIcon = (file: File): string => {
  const kind = classifyAttachmentKind(file.name, file.type)
  if (kind === 'pdf') return 'mdi-file-pdf-box'
  if (kind === 'image') return 'mdi-image-outline'
  if (kind === 'video') return 'mdi-video-outline'
  if (kind === 'audio') return 'mdi-music-note'
  return 'mdi-file-document-outline'
}

const stageFiles = (incoming: File[]) => {
  if (!incoming.length) return
  clearComposerError()
  const valid: File[] = []
  for (const file of incoming) {
    if (file.size > CHAT_MAX_ATTACHMENT_BYTES) {
      localError.value = `Plik „${file.name}” przekracza limit 50 MB.`
      continue
    }
    valid.push(file)
  }
  if (!valid.length) return
  const combined = [...pendingFiles.value, ...valid]
  if (combined.length > CHAT_MAX_ATTACHMENTS) {
    localError.value = `Można dodać maksymalnie ${CHAT_MAX_ATTACHMENTS} załączników w jednej wiadomości.`
    pendingFiles.value = combined.slice(0, CHAT_MAX_ATTACHMENTS)
    return
  }
  pendingFiles.value = combined
}

const removePendingFile = (idx: number) => {
  pendingFiles.value = pendingFiles.value.filter((_, i) => i !== idx)
}

const handleSend = () => {
  if (props.readOnly) return
  if (props.sending) return
  const body = draft.value.trim()
  const files = [...pendingFiles.value]
  if (!body && files.length === 0) return

  clearComposerError()
  const mentions = extractMentionsFromBody(
    body,
    props.directoryItems,
    explicitMentionIds.value,
    props.mentionGroups,
  )
  const replyTo = replyTarget.value?.id || undefined

  if (files.length > 0) {
    const kind = determineMessageTypeForFiles(files)
    emit('sendFiles', {
      files,
      kind,
      body,
      replyTo,
      mentions,
    })
    pendingFiles.value = []
    draft.value = ''
    replyTarget.value = null
    explicitMentionIds.value = []
    return
  }

  emit('sendText', {
    body,
    replyTo,
    mentions,
  })
  draft.value = ''
  replyTarget.value = null
  explicitMentionIds.value = []
}

/**
 * Wiadomość, której nie udało się wysłać, wraca do pola, o ile nikt nie zaczął pisać nowej.
 * Zwraca `true`, gdy tekst wrócił; z `append` dopisuje go po nowej linii do istniejącej treści.
 */
const restoreDraft = (
  unsent: { body: string; replyTo?: string; mentions: string[] },
  opts: { append?: boolean } = {},
): boolean => {
  if (pendingFiles.value.length && !opts.append) return false
  if (draft.value.trim()) {
    if (!opts.append) return false
    draft.value = `${draft.value}\n${unsent.body}`
    return true
  }
  draft.value = unsent.body
  // Ręczne przywrócenie nie kasuje odpowiedzi wybranej w międzyczasie.
  if (opts.append) return true
  replyTarget.value = props.messages.find((m) => m.id === unsent.replyTo) ?? null
  explicitMentionIds.value = [...unsent.mentions]
  return true
}

defineExpose({ restoreDraft })

let shiftEnterActive = false

const onComposerKeydown = (ev: KeyboardEvent) => {
  shiftEnterActive = Boolean(ev.shiftKey)
  if ((ev.key === 'Enter' || ev.keyCode === 13) && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault()
    handleSend()
  }
}

const onComposerBeforeInput = (ev: Event) => {
  const ie = ev as InputEvent
  if ((ie.inputType === 'insertLineBreak' || ie.inputType === 'insertParagraph') && !shiftEnterActive) {
    ev.preventDefault()
    handleSend()
  }
  shiftEnterActive = false
}

const openFilePicker = () => {
  fileInput.value?.click()
}

const onFilesPicked = (ev: Event) => {
  const input = ev.target instanceof HTMLInputElement ? ev.target : null
  const list = input?.files ? Array.from(input.files) : []
  if (list.length) {
    stageFiles(list)
  }
  if (input) input.value = ''
}

const onDropFiles = (ev: DragEvent) => {
  dragActive.value = false
  const list = ev.dataTransfer?.files ? Array.from(ev.dataTransfer.files) : []
  if (list.length) {
    stageFiles(list)
  }
}

const onPasteFiles = (ev: ClipboardEvent) => {
  const files = ev.clipboardData?.files ? Array.from(ev.clipboardData.files) : []
  if (files.length > 0) {
    ev.preventDefault()
    stageFiles(files)
  }
}

const submitPoll = () => {
  const q = pollQuestion.value.trim()
  const opts = pollOptions.value.map((o) => o.text.trim()).filter(Boolean)
  if (!q || opts.length < 2) return
  emit('createPoll', { question: q, options: opts, multi: pollMulti.value })
  pollQuestion.value = ''
  pollOptions.value = [createPollOption(), createPollOption()]
  pollMulti.value = false
  showPollDialog.value = false
}

const addPollOption = () => {
  if (pollOptions.value.length < 8) {
    pollOptions.value.push(createPollOption())
  }
}

const toggleSystemDetails = (id: string) => {
  expandedSystemIds.value = {
    ...expandedSystemIds.value,
    [id]: !expandedSystemIds.value[id],
  }
}
</script>

<template>
  <div
    class="chat-room-page"
    :class="{ 'chat-drop-active': dragActive }"
    @click="activePickerId = actionsForId = null"
    @dragover.prevent="dragActive = true"
    @dragleave.self="dragActive = false"
    @drop.prevent="onDropFiles"
  >
    <div class="chat-room-header">
      <QBtn
        v-if="showBackButton"
        flat
        round
        icon="mdi-arrow-left"
        data-testid="chat-back-btn"
        :aria-label="t('common.back', 'Wróć')"
        style="min-width: 44px; min-height: 44px"
        @click.stop="emit('back')"
      />

      <button
        type="button"
        class="chat-header-info-btn col"
        data-testid="chat-room-info-trigger"
        @click.stop="showInfo = true"
      >
        <div class="row items-center no-wrap chat-header-line">
          <UserAvatar
            v-if="dmPeerId"
            data-testid="chat-room-header-avatar"
            :uid="dmPeerId"
            :name="displayRoomName"
            size="28px"
            decorative
          />
          <span
            class="chat-status-dot"
            :class="isOnline ? 'chat-status-dot--online' : 'chat-status-dot--offline'"
          />
          <span class="chat-room-header-title ellipsis">{{ displayRoomName }}</span>
          <QIcon v-if="muted" name="mdi-bell-off-outline" size="15px" class="chat-muted-text" />
        </div>
      </button>

      <QBtn
        flat
        round
        icon="mdi-dots-vertical"
        data-testid="chat-room-actions-btn"
        :aria-label="t('chat.roomMenu', 'Opcje pokoju')"
        style="min-width: 44px; min-height: 44px"
        @click.stop
      >
        <QMenu auto-close>
          <QList style="min-width: 220px">
            <QItem clickable @click="showInfo = true">
              <QItemSection avatar><QIcon name="mdi-information-outline" /></QItemSection>
              <QItemSection>{{ t('chat.info.title', 'Informacje o pokoju') }}</QItemSection>
            </QItem>
            <QItem clickable data-testid="chat-room-search" @click="showSearch = true">
              <QItemSection avatar><QIcon name="mdi-magnify" /></QItemSection>
              <QItemSection>{{ t('chat.search.menu', 'Szukaj w czacie') }}</QItemSection>
            </QItem>
            <QItem clickable data-testid="chat-room-manage-pins" @click="showPinsManage = true">
              <QItemSection avatar><QIcon name="mdi-pin" /></QItemSection>
              <QItemSection>{{ t('chat.pin.manage', 'Zarządzaj przypiętymi') }}</QItemSection>
            </QItem>
            <QItem
              v-if="e2eeState === 'ready' && !e2eeNeedsRecovery"
              clickable
              style="min-height: 44px"
              data-testid="chat-room-e2ee-reset"
              @click="emit('e2eeReset')"
            >
              <QItemSection avatar><QIcon name="mdi-lock-reset" /></QItemSection>
              <QItemSection>{{ t('chat.e2ee.resetMenu', 'Zresetuj kod szyfrowania') }}</QItemSection>
            </QItem>
            <QItem
              v-if="isStaff && room?.roomType !== 'direct'"
              clickable
              data-testid="chat-room-mention-groups"
              @click="showMentionGroups = true"
            >
              <QItemSection avatar><QIcon name="mdi-account-multiple-outline" /></QItemSection>
              <QItemSection>{{ t('chat.mentions.manage', 'Grupy wzmianek') }}</QItemSection>
            </QItem>
            <QItem clickable data-testid="chat-room-prefs-menu" @click="showPrefsDialog = true">
              <QItemSection avatar><QIcon name="mdi-folder-outline" /></QItemSection>
              <QItemSection>{{ t('chat.prefs.menu', 'Folder i kolor czatu') }}</QItemSection>
            </QItem>
            <QItem clickable @click="emit('toggleMute', !muted)">
              <QItemSection avatar>
                <QIcon :name="muted ? 'mdi-bell-ring-outline' : 'mdi-bell-off-outline'" />
              </QItemSection>
              <QItemSection>
                {{
                  muted
                    ? t('chat.info.unmute', 'Włącz powiadomienia')
                    : t('chat.info.mute', 'Wycisz powiadomienia')
                }}
              </QItemSection>
            </QItem>
          </QList>
        </QMenu>
      </QBtn>
    </div>

    <div class="chat-tabs-bar">
      <QTabs v-model="tab" no-caps align="justify" active-class="chat-tab-active" indicator-color="primary">
        <QTab name="messages" :label="t('chat.tabMessages', 'Wiadomości')" />
        <QTab name="media" :label="t('chat.tabMedia', 'Media')" />
        <QTab name="files" :label="t('chat.tabFiles', 'Pliki')" />
        <QTab name="links" :label="t('chat.tabLinks', 'Linki')" />
      </QTabs>
    </div>

    <AnimatePresence>
      <motion.div
        v-if="showSearch"
        class="chat-search q-px-md q-py-sm"
        data-testid="chat-search"
        :variants="fadeSlideDownVariants"
        initial="hidden"
        animate="visible"
        exit="exit"
      >
        <QInput
          v-model="searchQuery"
          outlined
          autofocus
          data-testid="chat-search-input"
          :label="t('chat.search.placeholder', 'Szukaj w wiadomościach')"
          :hint="t('chat.search.hint', 'Szukamy tylko w wiadomościach odszyfrowanych na tym urządzeniu.')"
          @keyup.esc="showSearch = false"
        >
          <template #append>
            <QBtn
              flat
              round
              icon="mdi-close"
              data-testid="chat-search-close"
              :aria-label="t('chat.search.close', 'Zamknij wyszukiwanie')"
              style="min-width: 44px; min-height: 44px"
              @click="showSearch = false"
            />
          </template>
        </QInput>
        <QList
          v-if="searchResults.length"
          class="chat-search-results q-mt-sm"
          style="max-height: 40vh; overflow-y: auto"
        >
          <QItem
            v-for="m in searchResults"
            :key="m.id"
            clickable
            :data-testid="`chat-search-result-${m.id}`"
            style="min-height: 44px"
            @click="openSearchResult(m.id)"
          >
            <QItemSection>
              <QItemLabel class="ellipsis-2-lines">{{ m.body }}</QItemLabel>
              <QItemLabel caption>{{ m.authorName }} · {{ formatChatTime(m.created) }}</QItemLabel>
            </QItemSection>
          </QItem>
        </QList>
        <div
          v-else-if="(searchQuery || '').trim().length >= 2"
          class="text-caption chat-muted-text q-mt-sm"
          data-testid="chat-search-empty"
        >
          {{ t('chat.search.empty', 'Brak wyników w pobranych wiadomościach.') }}
        </div>
        <QBtn
          v-if="canLoadOlder"
          flat
          no-caps
          icon="mdi-history"
          class="q-mt-xs"
          data-testid="chat-search-older"
          :loading="loadingOlder"
          :label="t('chat.search.older', 'Szukaj we wcześniejszych wiadomościach')"
          style="min-height: 44px"
          @click="emit('loadOlder')"
        />
      </motion.div>
    </AnimatePresence>

    <ChatPinBanner
      v-if="tab === 'messages' && activePins.length"
      :pins="activePins"
      :room-name="displayRoomName"
      :can-unpin="canUnpin"
      @jump-to-message="scrollToMessage"
      @open-map-point="(id) => emit('openMapPoint', id)"
      @unpin="(id) => emit('deletePin', id)"
      @dismiss="dismissPin"
      @manage="showPinsManage = true"
    />

    <div
      v-if="e2eeNeedsRecovery"
      class="q-px-md q-py-sm"
      style="flex-shrink: 0; border-bottom: 1px solid var(--q-border)"
      data-testid="e2ee-recovery-banner"
    >
      <div class="row items-center no-wrap q-gutter-x-sm text-caption">
        <QIcon name="mdi-lock-clock" size="18px" />
        <span class="col">{{
          t('chat.e2ee.recoveryUnavailable', 'Historia szyfrowana jest niedostępna na tym urządzeniu.')
        }}</span>
      </div>
      <div class="row q-gutter-sm q-mt-sm">
        <QBtn
          outline
          no-caps
          color="primary"
          class="col"
          style="min-height: 44px"
          :label="t('chat.e2ee.recover', 'Przywróć kodem')"
          data-testid="e2ee-recover-open"
          @click="emit('e2eeRecover')"
        />
        <QBtn
          flat
          no-caps
          class="col"
          style="min-height: 44px"
          :label="t('chat.e2ee.reset', 'Zacznij od nowa')"
          data-testid="e2ee-reset-open"
          @click="emit('e2eeReset')"
        />
      </div>
    </div>

    <div
      v-if="e2eeState && !e2eeNeedsRecovery"
      class="row items-center no-wrap q-px-md q-py-xs text-caption chat-muted-text"
      style="flex-shrink: 0; min-height: 28px"
      data-testid="chat-e2ee-note"
    >
      <QIcon
        :name="e2eeState === 'ready' || e2eeState === 'no_access' ? 'mdi-lock' : 'mdi-lock-clock'"
        size="14px"
        class="q-mr-xs"
      />
      <span v-if="e2eeState === 'ready'">Szyfrowane end-to-end: treść widzą tylko osoby z tego pokoju.</span>
      <span v-else-if="e2eeState === 'waiting'"
        >Czekam na klucz od uczestnika pokoju. Wiadomości odblokują się same.</span
      >
      <span v-else-if="e2eeState === 'no_access'"
        >Nie jesteś członkiem tego pokoju, więc nie widzisz treści wiadomości (są szyfrowane).</span
      >
      <span v-else
        >Brak sieci i klucza na tym telefonie. Połącz się z internetem, aby odczytać wiadomości.</span
      >
    </div>

    <QBanner v-if="offline" dense class="bg-warning text-dark q-ma-sm rounded-borders" style="flex-shrink: 0">
      <template #avatar>
        <QIcon name="mdi-wifi-off" />
      </template>
      {{ t('chat.offlineBanner', 'Tryb offline — wiadomość zostanie wysłana po odzyskaniu sieci.') }}
    </QBanner>

    <div
      v-if="tab === 'messages'"
      ref="scrollContainer"
      class="chat-room-messages"
      @scroll.passive="onMessagesScroll"
    >
      <div v-if="loading && !messages.length" class="row justify-center q-pa-lg">
        <QSpinner color="primary" size="36px" />
      </div>

      <template v-else>
        <template v-for="(m, idx) in messages" :key="m.id">
          <div
            v-if="idx === firstUnreadIndex"
            class="chat-new-divider"
            data-testid="chat-new-messages-divider"
          >
            <span>{{ t('chat.newMessagesSince', 'Nowe wiadomości od Twojej ostatniej wizyty') }}</span>
          </div>
          <div
            class="chat-msg-row"
            :class="{
              'chat-msg-row--mine': isMine(m) && m.type !== 'system',
              'chat-msg-row--other': !isMine(m) && m.type !== 'system',
              'chat-msg-row--system': m.type === 'system',
              'chat-msg-row--highlight': highlightedMessageId === m.id,
              'chat-msg-row--active': activePickerId === m.id || actionsForId === m.id,
            }"
          >
            <div v-if="m.type === 'system'" class="chat-system-pill" :data-testid="`chat-msg-${m.id}`">
              <div>{{ m.body }}</div>
              <template v-if="m.systemMeta?.snippets?.length">
                <button type="button" class="chat-system-toggle" @click.stop="toggleSystemDetails(m.id)">
                  {{
                    expandedSystemIds[m.id]
                      ? t('chat.pin.less', 'Zwiń')
                      : t('chat.system.showHistory', 'Pokaż udostępnione wiadomości')
                  }}
                </button>
                <div v-if="expandedSystemIds[m.id]" class="chat-system-snippets">
                  <div v-for="sn in m.systemMeta.snippets" :key="sn.id" class="chat-system-snippet-item">
                    <span class="text-weight-bold">{{ sn.authorName }}:</span> {{ sn.preview }}
                  </div>
                </div>
              </template>
            </div>

            <div
              v-else
              class="chat-msg-wrap"
              :class="{
                'chat-msg-wrap--mention': messageMentionsUser(m, currentUserId),
              }"
            >
              <div
                v-if="showAuthor(m, idx)"
                class="chat-msg-author row items-center no-wrap"
                style="min-width: 0; max-width: 100%"
              >
                <UserAvatar
                  v-if="m.author"
                  :uid="m.author"
                  :name="m.authorName"
                  size="24px"
                  decorative
                  class="q-mr-xs"
                />
                <span class="ellipsis">{{ m.authorName }}</span>
              </div>

              <div class="chat-msg-bubble-line" :class="{ 'chat-msg-bubble-line--mine': isMine(m) }">
                <div
                  class="chat-msg-bubble"
                  :class="[
                    isMine(m) ? 'chat-msg-bubble--mine' : 'chat-msg-bubble--other',
                    groupedReactions(m.id).length ? 'chat-msg-bubble--with-reactions' : '',
                    m.attachments.length && !m.body && !m.replyTo && m.type !== 'poll'
                      ? 'chat-msg-bubble--media'
                      : '',
                  ]"
                  :style="
                    swipeMsgId === m.id && swipeOffsetPx > 0
                      ? { transform: `translateX(${swipeOffsetPx}px)` }
                      : undefined
                  "
                  :data-testid="`chat-msg-${m.id}`"
                  @click="onBubbleClick(m.id, $event)"
                  @pointerdown="(e) => onPointerDown(m, e)"
                  @pointermove="onPointerMove"
                  @pointerup="(e) => onPointerUp(m, e)"
                  @pointercancel="onPointerCancel"
                  @touchstart="(e) => onTouchStart(m, e)"
                  @touchmove="onTouchMove"
                  @touchend="(e) => onTouchEnd(m, e)"
                  @touchcancel="cancelGesture"
                >
                  <div
                    v-if="activePickerId === m.id"
                    class="chat-reaction-picker"
                    :class="{ 'chat-reaction-picker--below': pickerBelow }"
                    data-testid="reaction-picker"
                    @click.stop
                  >
                    <button
                      v-for="emoji in quickEmoji"
                      :key="emoji"
                      type="button"
                      class="chat-reaction-pick-btn"
                      @click.stop="onPickReaction(m.id, emoji)"
                    >
                      {{ emoji }}
                    </button>
                    <span class="chat-reaction-sep" />
                    <button
                      type="button"
                      class="chat-reaction-action-btn"
                      data-testid="reaction-reply-btn"
                      :aria-label="t('chat.reply.action', 'Odpowiedz')"
                      :title="t('chat.reply.action', 'Odpowiedz')"
                      @click.stop="startReply(m)"
                    >
                      <QIcon name="mdi-reply" size="18px" />
                    </button>
                  </div>

                  <div
                    v-if="m.deletedAt"
                    class="chat-msg-text chat-muted-text"
                    data-testid="chat-msg-deleted"
                  >
                    <QIcon name="mdi-delete-outline" size="14px" class="q-mr-xs" />{{
                      t('chat.delete.tombstone', 'Wiadomość usunięta')
                    }}
                  </div>
                  <template v-else>
                    <button
                      v-if="m.replyTo || m.replyPreview"
                      type="button"
                      class="chat-reply-quote"
                      :data-testid="`chat-msg-reply-${m.id}`"
                      @click.stop="m.replyTo && scrollToMessage(m.replyTo)"
                    >
                      <span class="chat-reply-quote-author">
                        {{
                          m.replyAuthorName ||
                          messageMap.get(m.replyTo || '')?.authorName ||
                          t('chat.reply.original', 'Wiadomość')
                        }}
                      </span>
                      <span class="chat-reply-quote-text ellipsis">
                        {{ replyQuoteText(m) }}
                      </span>
                    </button>

                    <ChatAttachmentList
                      v-if="m.attachments.length"
                      :message="m"
                      :file-url-resolver="fileUrlResolver"
                      :file-decryptor="fileDecryptor"
                    />

                    <template v-for="pollItem in pollEntry(m)" :key="pollItem.id">
                      <ChatPollCard
                        :poll="pollItem"
                        :votes="votesByPoll[pollItem.id] || []"
                        :current-user-id="currentUserId"
                        :user-names="pollUserNames"
                        :mine="isMine(m)"
                        @vote="(optId) => handleVotePoll(pollItem.id, optId)"
                      />
                    </template>

                    <div
                      v-if="m.body && m.type !== 'poll' && m.systemKind !== 'attendance'"
                      class="chat-msg-text"
                    >
                      <template v-for="(seg, sIdx) in parseBodySegments(m.body)" :key="sIdx">
                        <a
                          v-if="seg.type === 'link'"
                          :href="seg.href"
                          target="_blank"
                          rel="noopener noreferrer"
                          class="chat-msg-link"
                        >
                          {{ seg.value }}
                        </a>
                        <span v-else-if="seg.type === 'mention'" class="chat-mention-pill">
                          {{ seg.value }}
                        </span>
                        <template v-else>{{ seg.value }}</template>
                      </template>
                    </div>
                    <div
                      v-else-if="m.ciphertext && !m.body && m.type === 'text'"
                      class="chat-msg-text chat-muted-text"
                      data-testid="chat-msg-locked"
                    >
                      <QIcon name="mdi-lock" size="14px" class="q-mr-xs" />Brak klucza do tej wiadomości na
                      tym telefonie.
                    </div>

                    <ChatAttendanceCard
                      v-if="m.systemKind === 'attendance' && m.systemMeta?.checkId"
                      :check="attendanceChecks[String(m.systemMeta.checkId)]"
                      :current-user-id="currentUserId"
                      :is-staff="isStaff"
                      @confirm="handleConfirmAttendance"
                    />
                  </template>

                  <div class="chat-msg-footer">
                    <span
                      v-if="m.keyVersion === 0 && m.type === 'text' && m.body && !m.systemKind"
                      class="chat-msg-time q-mr-sm"
                      data-testid="chat-msg-legacy"
                    >
                      Sprzed szyfrowania
                    </span>
                    <span
                      v-if="m._state === 'sending' || m._state === 'queued'"
                      class="chat-msg-time"
                      data-testid="chat-msg-state"
                    >
                      <QIcon
                        :name="m._state === 'queued' ? 'mdi-clock-outline' : 'mdi-send-clock-outline'"
                        size="14px"
                        aria-hidden="true"
                      />
                      {{
                        m._state === 'queued'
                          ? t('chat.state.queued', 'Czeka na zasięg – wyśle się sama')
                          : t('chat.state.sending', 'Wysyłanie…')
                      }}
                    </span>
                    <span v-else-if="m._state !== 'failed'" class="chat-msg-time">
                      {{ formatChatTime(m.created) }}
                    </span>
                  </div>
                  <div v-if="m._state === 'failed'" class="chat-msg-failed" data-testid="chat-msg-state">
                    <QIcon name="mdi-alert-circle-outline" size="18px" aria-hidden="true" />
                    <span>{{ t('chat.state.failed', 'Nie wysłano') }}</span>
                    <QBtn
                      v-if="m.type === 'text'"
                      flat
                      no-caps
                      class="chat-msg-retry"
                      :label="t('chat.state.retry', 'Ponów')"
                      data-testid="chat-msg-retry"
                      @click.stop="emit('retryMessage', m.id)"
                    />
                  </div>

                  <div v-if="groupedReactions(m.id).length" class="chat-reactions-overlay">
                    <button
                      v-for="rx in groupedReactions(m.id)"
                      :key="rx.emoji"
                      type="button"
                      class="chat-reaction-badge"
                      :class="{ 'chat-reaction-badge--mine': rx.mine }"
                      data-testid="reaction-pill"
                      @click.stop="handleToggleReaction(m.id, rx.emoji)"
                    >
                      <span>{{ rx.emoji }}</span>
                      <span>{{ rx.count }}</span>
                    </button>
                  </div>
                </div>

                <QBtn
                  v-if="!readOnly && !m.deletedAt"
                  flat
                  round
                  dense
                  size="sm"
                  icon="mdi-dots-vertical"
                  class="chat-msg-more-btn"
                  :class="{ 'chat-msg-more-btn--active': activePickerId === m.id }"
                  data-testid="chat-msg-more-btn"
                  :data-msg-id="m.id"
                  :aria-label="t('chat.reply.action', 'Odpowiedz i opcje wiadomości')"
                  style="min-width: 44px; min-height: 44px"
                  @click.stop="toggleMessageActions(m.id)"
                />
              </div>
            </div>
          </div>
        </template>
      </template>
    </div>

    <div v-else-if="tab === 'media'" class="chat-room-messages">
      <div v-if="!mediaAttachments.length" class="chat-list-empty">
        {{ t('chat.emptyMedia', 'Brak zdjęć i filmów w tym pokoju.') }}
      </div>
      <div v-else class="q-pa-sm">
        <ChatAttachmentList :items="mediaAttachments" layout="grid" :file-decryptor="fileDecryptor" />
      </div>
    </div>

    <div v-else-if="tab === 'files'" class="chat-room-messages">
      <div v-if="!fileAttachments.length" class="chat-list-empty">
        {{ t('chat.emptyFiles', 'Brak plików i nagrań audio w tym pokoju.') }}
      </div>
      <div v-else class="q-pa-sm">
        <ChatAttachmentList :items="fileAttachments" :file-decryptor="fileDecryptor" />
      </div>
    </div>

    <div v-else class="chat-room-messages">
      <div v-if="!linkItems.length" class="chat-list-empty">
        {{ t('chat.emptyLinks', 'Brak udostępnionych linków.') }}
      </div>
      <QList v-else separator>
        <QItem
          v-for="item in linkItems"
          :key="item.id"
          tag="a"
          :href="item.url"
          target="_blank"
          rel="noopener noreferrer"
          clickable
        >
          <QItemSection avatar>
            <QIcon name="mdi-link-variant" />
          </QItemSection>
          <QItemSection>
            <QItemLabel class="ellipsis">{{ item.url }}</QItemLabel>
            <QItemLabel caption>{{ item.author }} · {{ item.time }}</QItemLabel>
          </QItemSection>
        </QItem>
      </QList>
    </div>

    <div v-if="tab === 'messages' && !readOnly" class="chat-composer-wrap" @click.stop @paste="onPasteFiles">
      <ChatMessageActionsBar
        :message="actionsMessage"
        :can-pin="isStaff"
        :can-publish-news="canPublishNews"
        :can-delete="!!actionsMessage && canDeleteMessage(actionsMessage)"
        @delete="actionsMessage && askDeleteMessage(actionsMessage)"
        @reply="actionsMessage && startReply(actionsMessage)"
        @copy="actionsMessage && copyMessage(actionsMessage)"
        @pin="actionsMessage && openPinForMessage(actionsMessage)"
        @publish-news="actionsMessage && openPublishNews(actionsMessage)"
        @close="actionsForId = null"
      />

      <QBanner
        v-if="activeComposerError"
        dense
        class="bg-negative text-white q-px-sm q-py-xs"
        data-testid="chat-composer-error"
      >
        <template #avatar>
          <QIcon name="mdi-alert-circle-outline" size="18px" />
        </template>
        <span class="text-caption">{{ activeComposerError }}</span>
        <template #action>
          <QBtn
            flat
            dense
            round
            icon="mdi-close"
            color="white"
            aria-label="Zamknij komunikat błędu"
            @click="clearComposerError"
          />
        </template>
      </QBanner>

      <motion.div
        v-if="mentionQuery !== null && mentionCandidates.length"
        class="chat-mention-menu"
        data-testid="chat-mention-menu"
        :variants="fadeSlideDownVariants"
        initial="hidden"
        animate="visible"
      >
        <button
          v-for="cand in mentionCandidates"
          :key="cand.userId"
          type="button"
          class="chat-mention-menu-item"
          @click="insertMention(cand)"
        >
          <span class="row items-center no-wrap" style="min-width: 0">
            <UserAvatar
              v-if="cand.userId !== 'all' && !cand.userId.startsWith('group:')"
              :uid="cand.userId"
              :name="cand.displayName"
              size="28px"
              decorative
              class="q-mr-sm"
            />
            <span class="text-weight-medium ellipsis">@{{ cand.displayName }}</span>
          </span>
          <span class="text-caption chat-muted-text" style="flex-shrink: 0">{{ cand.roleLabel }}</span>
        </button>
      </motion.div>

      <div v-if="replyTarget" class="chat-reply-bar" data-testid="chat-reply-bar">
        <div class="col" style="min-width: 0">
          <div class="text-caption text-weight-bold">
            {{ t('chat.reply.to', 'Odpowiadasz') }}: {{ replyTarget.authorName }}
          </div>
          <div class="text-caption ellipsis chat-muted-text">
            {{ replyTarget.body || t('chat.reply.attachment', 'Załącznik') }}
          </div>
        </div>
        <QBtn
          flat
          round
          dense
          icon="mdi-close"
          data-testid="chat-reply-cancel"
          :aria-label="t('common.cancel', 'Anuluj')"
          style="min-width: 44px; min-height: 44px"
          @click="replyTarget = null"
        />
      </div>

      <div
        v-if="pendingFiles.length > 0"
        class="chat-pending-attachments row items-center q-gutter-xs q-px-sm q-py-xs"
        data-testid="chat-pending-attachments"
      >
        <div
          v-for="(pf, pfIdx) in pendingFiles"
          :key="`${pf.name}-${pf.size}-${pfIdx}`"
          class="row items-center no-wrap"
        >
          <QChip
            dense
            square
            color="primary"
            text-color="white"
            :icon="pendingFileIcon(pf)"
            class="q-ma-none"
          >
            <span class="ellipsis" style="max-width: 170px">{{ pf.name }}</span>
            <span class="text-caption q-ml-xs">({{ formatFileSize(pf.size) }})</span>
          </QChip>
          <QBtn
            flat
            dense
            round
            size="sm"
            icon="mdi-close"
            data-testid="chat-pending-remove"
            :aria-label="`Usuń załącznik ${pf.name}`"
            @click="removePendingFile(pfIdx)"
          />
        </div>
      </div>

      <form
        class="chat-composer row items-center no-wrap"
        data-testid="chat-composer-form"
        @submit.prevent="handleSend"
        @beforeinput="onComposerBeforeInput"
      >
        <input ref="fileInput" type="file" multiple hidden @change="onFilesPicked" />
        <QBtnDropdown
          flat
          round
          icon="mdi-plus"
          content-class="chat-composer-menu"
          menu-anchor="top start"
          menu-self="bottom start"
          :menu-offset="[0, 6]"
          data-testid="chat-composer-add"
          :aria-label="t('chat.composerAdd', 'Dodaj załącznik lub ankietę')"
          style="min-width: 44px; min-height: 44px"
        >
          <QList dense>
            <QItem clickable dense data-testid="chat-attach-btn" @click="openFilePicker">
              <QItemSection avatar><QIcon name="mdi-paperclip" size="18px" /></QItemSection>
              <QItemSection>{{ t('chat.attach', 'Załącz plik') }}</QItemSection>
            </QItem>
            <QItem clickable dense data-testid="chat-poll-btn" @click="showPollDialog = true">
              <QItemSection avatar><QIcon name="mdi-poll" size="18px" /></QItemSection>
              <QItemSection>{{ t('chat.poll.new', 'Utwórz ankietę') }}</QItemSection>
            </QItem>
            <QItem
              v-if="isStaff && room?.roomType !== 'direct'"
              clickable
              dense
              data-testid="chat-attendance-open"
              @click="showAttendanceDialog = true"
            >
              <QItemSection avatar><QIcon name="mdi-account-check-outline" size="18px" /></QItemSection>
              <QItemSection>Sprawdź obecność</QItemSection>
            </QItem>
            <QItem
              v-if="isStaff"
              clickable
              dense
              data-testid="chat-announcement-open"
              @click="openAnnouncementDialog"
            >
              <QItemSection avatar><QIcon name="mdi-bullhorn-outline" size="18px" /></QItemSection>
              <QItemSection>{{ t('chat.pin.newAnnouncement', 'Dodaj ogłoszenie') }}</QItemSection>
            </QItem>
          </QList>
        </QBtnDropdown>
        <QInput
          v-model="draft"
          dense
          outlined
          rounded
          autogrow
          enterkeyhint="send"
          :aria-label="t('chat.composerPlaceholder', 'Napisz wiadomość… (@ wzmiń osobę)')"
          class="col chat-composer-input"
          :placeholder="
            pendingFiles.length > 0
              ? t('chat.attachmentCaptionPlaceholder', 'Dodaj opis do załącznika (opcjonalnie)…')
              : t('chat.composerPlaceholderShort', 'Napisz wiadomość…')
          "
          input-style="font-size:max(16px, var(--fs-md));"
          data-testid="chat-composer-input"
          @keydown="onComposerKeydown"
          @beforeinput="onComposerBeforeInput"
        />
        <QBtn
          color="primary"
          round
          unelevated
          icon="mdi-send"
          data-testid="chat-send-btn"
          :loading="sending"
          :disable="(!draft.trim() && pendingFiles.length === 0) || sending"
          :aria-label="t('chat.send', 'Wyślij')"
          style="min-width: 44px; min-height: 44px"
          @click="handleSend"
        />
      </form>
    </div>

    <ChatPublishNewsDialog
      v-model="publishDialogOpen"
      :title="publishDraft.title"
      :body="publishDraft.body"
      @confirm="confirmPublishNews"
    />

    <ChatPublishNewsDialog
      v-model="announcementNewsOpen"
      mode="announcement"
      :title="''"
      :body="''"
      @confirm="(payload) => emit('createAnnouncement', payload)"
    />

    <ChatGroupMembersDialog
      v-model="groupMembersOpen"
      :candidates="directoryItems"
      :member-ids="groupMemberIds"
      @save="onGroupMembersSave"
    />

    <ChatAttendanceDialog
      v-model="showAttendanceDialog"
      :directory-items="attendancePeople"
      :current-user-id="currentUserId"
      @create="
        (payload) => {
          showAttendanceDialog = false
          emit('createAttendance', payload)
        }
      "
    />

    <ChatRoomInfoDialog
      v-model="showInfo"
      :room="room"
      :current-user-id="currentUserId"
      :muted="muted"
      :is-staff="isStaff"
      :can-manage-group="canManageGroup"
      :pins="activePins"
      :directory-items="directoryItems"
      :message-authors="messageAuthors"
      :room-name="displayRoomName"
      @toggle-mute="(v) => emit('toggleMute', v)"
      @unpin="(id) => emit('deletePin', id)"
      @jump-to-message="scrollToMessage"
      @open-map-point="(id) => emit('openMapPoint', id)"
      @start-direct="(userId) => emit('openDirect', userId)"
      @manage-group="groupMembersOpen = true"
      @manage-pins="showPinsManage = true"
      @open-prefs="showPrefsDialog = true"
    />

    <ChatPinsManageDialog
      v-model="showPinsManage"
      :pins="pins"
      :can-manage="canUnpin"
      :can-create="isStaff"
      @create="openCreatePinFromManager"
      @edit="openEditPinFromManager"
      @delete="(id) => emit('deletePin', id)"
      @jump-to-message="scrollToMessage"
    />

    <ChatRoomPrefsDialog
      v-model="showPrefsDialog"
      :room-name="displayRoomName"
      :initial-folder="roomPref?.folder || ''"
      :initial-color="roomPref?.color || ''"
      :existing-folders="existingFolders"
      @save="(payload) => emit('updateRoomPref', payload)"
    />

    <ChatAnnouncementDialog
      v-model="showAnnouncementDialog"
      :map-points="mapPoints"
      :initial-kind="pinDialogDefaults.kind"
      :initial-message-id="pinDialogDefaults.messageId"
      :initial-body="pinDialogDefaults.body"
      :edit-pin="editingPin"
      @update:model-value="
        (v: boolean) => {
          if (!v) editingPin = null
        }
      "
      @submit="(payload) => emit('createPin', payload)"
      @update="(payload) => emit('updatePin', payload)"
    />

    <QDialog :model-value="!!deleteConfirmId" @update:model-value="(v) => !v && (deleteConfirmId = null)">
      <QCard style="max-width: 94vw; width: 360px; border-radius: 16px" data-testid="chat-delete-dialog">
        <QCardSection>
          <div class="text-subtitle1 text-weight-bold">
            {{ t('chat.delete.title', 'Usunąć wiadomość?') }}
          </div>
          <div class="q-mt-sm">
            {{
              t('chat.delete.body', 'Wiadomość zniknie u wszystkich w tym pokoju. Tego nie da się cofnąć.')
            }}
          </div>
        </QCardSection>
        <QCardActions align="right" class="q-pa-md q-pt-none">
          <QBtn
            flat
            no-caps
            :label="t('common.cancel', 'Anuluj')"
            style="min-height: 44px"
            data-testid="chat-delete-cancel"
            @click="deleteConfirmId = null"
          />
          <QBtn
            color="negative"
            unelevated
            no-caps
            rounded
            :label="t('chat.delete.confirm', 'Usuń')"
            style="min-height: 44px"
            data-testid="chat-delete-confirm"
            @click="confirmDeleteMessage"
          />
        </QCardActions>
      </QCard>
    </QDialog>

    <QDialog v-model="showMentionGroups">
      <QCard style="max-width: 94vw; width: 420px; border-radius: 16px" data-testid="mention-groups-dialog">
        <QCardSection class="row items-center q-pb-xs">
          <div class="text-subtitle1 text-weight-bold col">
            {{ t('chat.mentions.manage', 'Grupy wzmianek') }}
          </div>
          <QBtn
            flat
            round
            icon="mdi-close"
            :aria-label="t('common.close', 'Zamknij')"
            style="min-width: 44px; min-height: 44px"
            @click="showMentionGroups = false"
          />
        </QCardSection>
        <QCardSection class="q-pt-none">
          <div v-for="g in mentionGroups" :key="g.id" class="row items-center q-py-xs">
            <div class="col">
              <span class="text-weight-medium">@{{ g.tag }}</span>
              <span class="text-caption chat-muted-text q-ml-sm">{{ g.members.length }} os.</span>
            </div>
            <QBtn
              flat
              round
              icon="mdi-delete-outline"
              :aria-label="t('chat.mentions.deleteGroup', 'Usuń grupę')"
              :data-testid="`mention-group-delete-${g.id}`"
              style="min-width: 44px; min-height: 44px"
              @click="emit('deleteMentionGroup', g.id)"
            />
          </div>
          <div v-if="!mentionGroups.length" class="text-caption chat-muted-text">
            {{ t('chat.mentions.noGroups', 'Brak grup wzmianek.') }}
          </div>
        </QCardSection>
        <QCardSection class="q-gutter-sm">
          <QInput
            v-model="groupTagDraft"
            outlined
            dense
            data-testid="mention-group-tag"
            :label="t('chat.mentions.groupName', 'Nazwa grupy (np. Autokar 1)')"
            :hint="normalizedGroupTag ? `@${normalizedGroupTag}` : ''"
            input-style="font-size:max(16px, var(--fs-md));"
          />
          <div class="text-caption chat-muted-text">
            {{ t('chat.mentions.pickMembers', 'Kto należy do grupy:') }}
          </div>
          <div style="max-height: 220px; overflow-y: auto">
            <QCheckbox
              v-for="entry in directoryItems.filter((d) => d.userId !== currentUserId)"
              :key="entry.userId"
              :model-value="groupMembersDraft.includes(entry.userId)"
              :label="entry.displayName"
              :data-testid="`mention-group-member-${entry.userId}`"
              class="full-width"
              style="min-height: 44px"
              @update:model-value="toggleGroupMember(entry.userId)"
            />
          </div>
        </QCardSection>
        <QCardActions align="right" class="q-pa-md q-pt-none">
          <QBtn
            color="primary"
            unelevated
            no-caps
            rounded
            :disable="!canSaveMentionGroup"
            :label="t('chat.mentions.saveGroup', 'Zapisz grupę')"
            data-testid="mention-group-save"
            style="min-height: 44px"
            @click="saveMentionGroup"
          />
        </QCardActions>
      </QCard>
    </QDialog>

    <QDialog v-model="showPollDialog">
      <QCard style="min-width: 320px; max-width: 94vw; width: 420px; border-radius: 16px">
        <QCardSection class="row items-center q-pb-xs">
          <div class="text-subtitle1 text-weight-bold col">
            {{ t('chat.poll.newTitle', 'Nowa ankieta') }}
          </div>
          <QBtn
            flat
            round
            icon="mdi-close"
            :aria-label="t('common.close', 'Zamknij')"
            style="min-width: 44px; min-height: 44px"
            @click="showPollDialog = false"
          />
        </QCardSection>

        <QCardSection class="q-gutter-sm">
          <QInput
            v-model="pollQuestion"
            outlined
            dense
            :label="t('chat.poll.question', 'Pytanie ankiety')"
            input-style="font-size:max(16px, var(--fs-md));"
          />
          <QInput
            v-for="(opt, idx) in pollOptions"
            :key="opt.id"
            v-model="opt.text"
            outlined
            dense
            :label="`${t('chat.poll.option', 'Opcja')} ${idx + 1}`"
            input-style="font-size:max(16px, var(--fs-md));"
          />
          <QBtn
            v-if="pollOptions.length < 8"
            flat
            no-caps
            icon="mdi-plus"
            :label="t('chat.poll.addOption', 'Dodaj opcję')"
            style="min-height: 44px"
            @click="addPollOption"
          />
          <QCheckbox v-model="pollMulti" :label="t('chat.poll.multi', 'Zezwól na wielokrotny wybór')" />
        </QCardSection>

        <QCardActions align="right" class="q-pa-md q-pt-none">
          <QBtn
            flat
            no-caps
            :label="t('common.cancel', 'Anuluj')"
            style="min-height: 44px"
            @click="showPollDialog = false"
          />
          <QBtn
            color="primary"
            unelevated
            no-caps
            rounded
            :disable="!pollQuestion.trim() || pollOptions.filter((o) => o.text.trim()).length < 2"
            :label="t('chat.poll.create', 'Utwórz ankietę')"
            style="min-height: 44px"
            @click="submitPoll"
          />
        </QCardActions>
      </QCard>
    </QDialog>
  </div>
</template>
