import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import {
  ChatE2ee,
  RealtimeClient,
  createChatKeyTransport,
  createChatRepositories,
  createIndexedDbKeyStore,
  createQrPairingTransport,
  decryptMessages,
  fail,
  newIdempotencyKey,
  ok,
  sealAttachments,
} from '@ordynariat/api-client'
import { useChatE2ee } from '@ordynariat/ui/composables/useChatE2ee'
import { messageReencrypt } from '@/app/messageReencrypt'
import { onQueuedMessageSent, writeQueue } from '@/app/queue'
import { notifyLater } from '@/app/notifyLater'
import { router } from '@/router'
import { requestPersistentStorage } from '@/app/storagePersistence'
import {
  ChatCryptoError,
  buildPinExpiresAt,
  generateIdentity,
  mergeCaughtUp,
  samePendingCopy,
  takePendingCopy,
  toChatMessage,
  unwrapPairingPayload,
  wrapPairingPayload,
  type ChatDirectoryEntry,
  type ChatAttendanceCheck,
  type ChatMessage,
  type ChatMentionGroup,
  type ChatPin,
  type ChatPinExpiryPreset,
  type ChatPinKind,
  type ChatPoll,
  type ChatPollVote,
  type ChatReaction,
  type ChatRoom,
  type ChatRoomColor,
  type ChatRoomPref,
} from '@ordynariat/shared'
import { messageMentionsUser } from '@ordynariat/ui/utils/chat'
import { makeChatThumbnail } from '@ordynariat/ui/utils/image'
import { sessionClient, useSessionStore } from './session'
import { usePilgrimageStore } from './pilgrimage'
import { useGroupFeaturesStore } from './groupFeatures'
import { chatUnreadTotal } from './chatUnread'
import { loadRoomCache, saveRoomCache, clearAllChatCache } from '@/features/chat/cache'
import { isChatOffError, isPilgrimageChatOffError, pilgrimageChatOffMessage } from '@/utils/chatAvailability'

type MsgState = 'sending' | 'sent' | 'failed' | 'queued'
export interface UiMessage extends ChatMessage {
  _state?: MsgState
  _tempId?: string
}

/**
 * #757: stan wczytań pokoju w jednej numeracji - numer ostatniego żądania, numer zastosowanej
 * odpowiedzi i liczba otwartych wczytań. Dociąg bierze numer z tej samej sekwencji co strona.
 */
interface MessagesLoad {
  requested: number
  applied: number
  open: number
}

export const useChatStore = defineStore('chat', () => {
  const session = useSessionStore()
  const pilgrimageStore = usePilgrimageStore()
  const groupFeatures = useGroupFeaturesStore()
  const chatDisabled = (): boolean => groupFeatures.disabled.includes('chat')

  /** ADR-0117: odmowa z powodu wyłączonego czatu pielgrzymki domyka czat (strażnik tras wyprowadza). */
  const noteChatOff = (error: unknown): void => {
    if (isPilgrimageChatOffError(error)) groupFeatures.setPilgrimageChatDisabled(true)
  }

  /** Jak `noteChatOff`, ale dla obietnic żądań: wynik i błąd lecą dalej bez zmian. */
  const guardChatOff = <T>(work: Promise<T>): Promise<T> =>
    work.catch((error: unknown) => {
      noteChatOff(error)
      throw error
    })

  const rooms = ref<ChatRoom[]>([])
  const messagesByRoom = ref<Record<string, UiMessage[]>>({})
  const reactionsByMessage = ref<Record<string, ChatReaction[]>>({})
  const polls = ref<Record<string, ChatPoll>>({})
  const votesByPoll = ref<Record<string, ChatPollVote[]>>({})
  const pinsByRoom = ref<Record<string, ChatPin[]>>({})
  const mentionGroupsByRoom = ref<Record<string, ChatMentionGroup[]>>({})
  const prefsByRoom = ref<Record<string, ChatRoomPref>>({})
  const directory = ref<ChatDirectoryEntry[]>([])
  const attendanceChecks = ref<Record<string, ChatAttendanceCheck>>({})
  const pilgrimagePhone = ref('')
  const groupPhones = ref<Record<string, string>>({})
  const loadingDirectory = ref(false)
  const loadingRooms = ref(false)
  const loadingMessages = ref<Record<string, boolean>>({})
  /** ADR-0063: serwer nie ma starszych wiadomości tego pokoju (ostatnia strona była niepełna). */
  const olderExhaustedByRoom = ref<Record<string, boolean>>({})
  const error = ref<string | null>(null)
  const unread = ref<Record<string, string>>({}) // roomId -> lastSeen created
  const realtimeConnected = ref(typeof navigator !== 'undefined' ? navigator.onLine : true)

  let realtime: RealtimeClient | null = null
  let chatRepos: ReturnType<typeof createChatRepositories> | null = null
  /** Rośnie przy stopRealtime: odpowiedź dociągu sprzed zatrzymania (wylogowanie, wyłączony czat) jest nieaktualna. */
  let realtimeEpoch = 0
  /**
   * #715: czy ten klient realtime był już połączony. Pierwsze `online` nie liczy kotwicy -
   * lista sprzed połączenia nie dowodzi przerwy; reset przy tworzeniu klienta (także po 403).
   */
  let realtimeEverConnected = false
  /** #715: dociąg po ponownym połączeniu - co najwyżej jeden trwający i jeden oczekujący. */
  let catchUpRun: Promise<void> | null = null
  let catchUpPending = false

  const getRepos = () => {
    if (!chatRepos) chatRepos = createChatRepositories(sessionClient)
    return chatRepos
  }

  // ADR-0060: silnik E2E tworzony dopiero po zalogowaniu; klucze w IndexedDB (non-extractable).
  let e2eeEngine: ChatE2ee | null = null
  const getE2ee = (): ChatE2ee | null => {
    const userId = session.userId
    if (!userId) return null
    e2eeEngine ??= new ChatE2ee({
      userId,
      transport: createChatKeyTransport(sessionClient, userId),
      store: createIndexedDbKeyStore(),
    })
    return e2eeEngine
  }
  /**
   * ADR-0117: useChatE2ee połyka błędy silnika, więc odmowę czatu rozpoznajemy tutaj,
   * przy źródle - inaczej 403 z `chat_user_keys` wygląda jak brak sieci albo klucza.
   * Proxy przekazuje każdą metodę silnika (także dodane później), z `this` silnika.
   */
  const guardedEngine = (engine: ChatE2ee): ChatE2ee =>
    new Proxy(engine, {
      get(target, prop) {
        if (prop === 'init') return () => guardChatOff(target.init())
        if (prop === 'prepareRoom') return (room: string) => guardChatOff(target.prepareRoom(room))
        const value = Reflect.get(target, prop)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })

  const e2ee = useChatE2ee(
    () => {
      const engine = getE2ee()
      return engine ? guardedEngine(engine) : null
    },
    {
      onRoomReady: (roomId) => void loadMessages(roomId),
      // Klucze E2E żyją w IndexedDB obok cache wiadomości: bez trwałego magazynu
      // przeglądarka może je usunąć przy braku miejsca, a wtedy czat trzeba odblokować kodem.
      requestStoragePersistence: requestPersistentStorage,
      getOwner: () => session.userId,
    },
  )
  const decryptForRoom = async <T extends ChatMessage>(roomId: string, messages: T[]): Promise<T[]> => {
    const plain = await decryptMessages(getE2ee(), roomId, messages)
    e2ee.noteDecrypted(roomId, plain)
    return plain
  }
  const E2EE_LOCKED_MESSAGE = 'Czat jest odblokowywany. Poczekaj chwilę i spróbuj ponownie.'
  const e2eeError = (retryable: boolean) => ({
    ok: false as const,
    error: { kind: 'validation' as const, message: E2EE_LOCKED_MESSAGE, retryable },
  })

  // #800: tekst wraca z szyfrogramu tylko w pamięci i od razu dostaje bieżący klucz pokoju.
  messageReencrypt.run = async (roomId, old, idempotencyKey) => {
    const engine = getE2ee()
    const author = session.userId
    if (!engine || !author) return ok(null)
    if (!(await e2ee.ensureRoom(roomId))) {
      // Bez dostępu do pokoju klucz nie przyjdzie: zostaje powód odmowy z serwera.
      const state = e2ee.roomState.value[roomId]
      if (state !== 'waiting' && state !== 'offline_no_key') return ok(null)
      return fail({
        kind: 'validation',
        message: 'Telefon nie ma jeszcze nowego klucza tego czatu. Wiadomość czeka.',
        retryable: true,
      })
    }
    try {
      const { text, files } = await engine.decryptContent(roomId, { ...old, author })
      const fresh = await engine.encrypt(roomId, text, files)
      if (fresh.keyVersion === old.keyVersion) return ok(null)
      // Po szyfrogramie zdarzenie na żywo rozpoznaje kopię na ekranie.
      for (const [tempId, out] of outgoing) {
        const copy = out.idempotencyKey === idempotencyKey ? localCopy(roomId, tempId) : undefined
        if (copy) copy.ciphertext = fresh.ciphertext
      }
      return ok(fresh)
    } catch (error) {
      if (!(error instanceof ChatCryptoError)) throw error
      return fail({
        kind: 'validation',
        message: 'Nie można odczytać tej wiadomości na tym telefonie. Napisz ją jeszcze raz.',
        retryable: false,
      })
    }
  }

  // #724: klucz efemeryczny bieżącej sesji parowania QR (komputer) - tylko w pamięci.
  let pendingQrKey: CryptoKey | null = null

  const startE2eeQrUnlock = async () => {
    const eph = await generateIdentity()
    pendingQrKey = eph.privateKey
    const res = await createQrPairingTransport(sessionClient).createPairing(eph.publicKey)
    return {
      pairingId: res.id,
      verifyCode: res.verifyCode,
      ephemeralPub: eph.publicKey,
      expiresAt: res.expiresAt,
    }
  }

  const pollE2eeQrUnlock = async (pairingId: string) => {
    const res = await createQrPairingTransport(sessionClient).consumePairing(pairingId)
    if (res.status === 'completed') {
      return { status: 'approved' as const, wrappedPayload: res.wrappedPayload }
    }
    return { status: 'pending' as const }
  }

  const completeE2eeQrUnlock = async (pairingId: string, wrappedPayload: string): Promise<boolean> => {
    const key = pendingQrKey
    pendingQrKey = null
    if (!key) return false
    const code = await unwrapPairingPayload(wrappedPayload, key, {
      pairingId,
      userId: session.userId ?? '',
    })
    return await e2ee.recover(code)
  }

  /** Telefon: odblokowuje komputer, wysyłając mu zaszyfrowany własny kod awaryjny. */
  const approveE2eeQrPairing = async (input: {
    pairingId: string
    ephemeralPub: string
    verifyCode: string
  }): Promise<void> => {
    const code = await e2ee.loadEmergencyCode()
    if (!code) throw new Error('Brak klucza czatu na tym urządzeniu.')
    const wrappedPayload = await wrapPairingPayload(code, input.ephemeralPub, {
      pairingId: input.pairingId,
      userId: session.userId ?? '',
    })
    await createQrPairingTransport(sessionClient).approvePairing({
      pairingId: input.pairingId,
      verifyCode: input.verifyCode,
      wrappedPayload,
    })
  }

  const activePilgrimageId = computed(() => pilgrimageStore.active?.id || pilgrimageStore.activeId || '')

  const sortedRooms = computed(() =>
    [...rooms.value].sort((a, b) =>
      String(b.lastMessageAt || b.updated || '').localeCompare(String(a.lastMessageAt || a.updated || '')),
    ),
  )

  /** Numer żądania listy pokoi: spóźniona odpowiedź nie zdejmuje wskaźnika nowszego żądania. */
  let roomsRequestId = 0

  const loadRooms = async () => {
    const pid = activePilgrimageId.value
    if (!pid) {
      rooms.value = []
      return
    }
    const requestId = ++roomsRequestId
    loadingRooms.value = true
    error.value = null
    try {
      const epoch = realtimeEpoch
      const res = await getRepos().rooms.listByPilgrimage(pid)
      // Odpowiedź po wylogowaniu albo dla pielgrzymki, która przestała być aktywna, nie wraca do stanu.
      if (epoch !== realtimeEpoch || pid !== activePilgrimageId.value) return
      if (res.ok) rooms.value = res.data
      else {
        noteChatOff(res.error)
        if (isChatOffError(res.error)) {
          // Wyścig z wyłączeniem czatu: cisza zamiast błędu i pustej listy.
          rooms.value = []
          error.value = null
        } else error.value = res.error.message
      }
    } finally {
      if (requestId === roomsRequestId) loadingRooms.value = false
    }
  }

  /** Kopia lokalna (wysyłana, w kolejce albo nieudana) zostaje, dopóki serwer jej nie potwierdzi. */
  const isLocalCopy = (m: UiMessage): boolean =>
    m._state === 'sending' || m._state === 'queued' || m._state === 'failed'

  /**
   * #755: starsza strona z potwierdzonym wierszem zużywa kopię lokalną tak samo jak scalanie
   * najnowszej strony. Wiersz już znany kopii nie zużywa - może czekać na własne potwierdzenie.
   */
  const mergeOlder = (existing: UiMessage[], incoming: UiMessage[]): UiMessage[] => {
    const ids = new Set(existing.map((m) => m.id))
    const fresh = incoming.filter((m) => !ids.has(m.id))
    const copies = existing.filter(isLocalCopy)
    const consumed = new Set<string>()
    for (const m of fresh) takePendingCopy(copies, m, consumed)
    return [...fresh, ...existing.filter((m) => !consumed.has(m.id))]
  }

  /** #757: stan wczytań pokoju - spóźniona odpowiedź starszego nie nadpisze nowszej. */
  const messagesLoadByRoom = new Map<string, MessagesLoad>()
  const messagesLoad = (roomId: string): MessagesLoad => {
    const load = messagesLoadByRoom.get(roomId) ?? { requested: 0, applied: 0, open: 0 }
    messagesLoadByRoom.set(roomId, load)
    return load
  }

  /** #771: pokoje, których zapisana historia jest już w pamięci (albo właśnie się wczytuje). */
  const hydration = new Map<string, Promise<void>>()

  /**
   * #771: jednorazowo dokłada do pamięci historię zapisaną na telefonie. Bez tego zdarzenie na żywo
   * dla nieotwartego pokoju zapisałoby listę z jedną wiadomością w miejsce całej historii.
   */
  const hydrateRoom = (roomId: string): Promise<void> => {
    const known = hydration.get(roomId)
    if (known) return known
    const epoch = realtimeEpoch
    const read = async (): Promise<void> => {
      const cached = await loadRoomCache(roomId)
      if (!cached?.length) return
      await e2ee.ensureRoom(roomId)
      const plain = await decryptForRoom(roomId, cached)
      // Po wylogowaniu zapis nie wraca do stanu; następne wejście wczyta go od nowa.
      if (epoch !== realtimeEpoch) return
      // Zapisane wiadomości już raz przyszły na ten telefon, więc nie są teraz nowe.
      const newest = plain.at(-1)?.created
      if (newest && !unread.value[roomId]) unread.value[roomId] = newest
      // Zapis to wiersze serwera, więc scalanie traktuje bieżące wiersze jako nowsze.
      const now = messagesByRoom.value[roomId] || []
      messagesByRoom.value[roomId] = mergeCaughtUp({
        current: now,
        fetched: plain.map((m) => ({ ...m, _state: 'sent' as MsgState })),
        isLocalCopy,
        changedDuringCatchUp: new Set(now.map((m) => m.id)),
      })
    }
    const job: Promise<void> = read().then(() => {
      if (epoch !== realtimeEpoch && hydration.get(roomId) === job) hydration.delete(roomId)
    })
    hydration.set(roomId, job)
    return job
  }

  /** Zapisuje listę pokoju razem z historią, która była już na telefonie (#771). */
  const persistRoom = async (roomId: string): Promise<void> => {
    const epoch = realtimeEpoch
    await hydrateRoom(roomId)
    // Zatrzymanie w trakcie czytania: lista w pamięci nie ma historii i nie może jej zastąpić.
    if (epoch !== realtimeEpoch) return
    await saveRoomCache(roomId, messagesByRoom.value[roomId] || [])
  }

  const loadMessages = async (roomId: string, opts: { before?: string } = {}) => {
    loadingMessages.value[roomId] = true
    const epoch = realtimeEpoch
    const load = messagesLoad(roomId)
    load.open += 1
    let changes: Set<string> | null = null
    try {
      if (!opts.before) await e2ee.ensureRoom(roomId)
      if (!opts.before) await hydrateRoom(roomId)
      if (typeof navigator !== 'undefined' && !navigator.onLine) return
      // #757: numer żądania bierze się przy wysłaniu strony, nie przed czekaniem na tożsamość
      // albo cache - dociąg wykonany w międzyczasie unieważniłby tę, potrzebną stronę.
      // Śledzenie zmian też startuje tutaj: strona zawiera zmiany sprzed żądania.
      changes = beginRealtimeChanges(roomId)
      const requestId = ++load.requested
      const changed = changes
      const res = await getRepos().messages.list(roomId, { perPage: 30, before: opts.before })
      if (!res.ok) noteChatOff(res.error)
      if (res.ok) {
        const incoming = await decryptForRoom(roomId, (res.data.items as UiMessage[]).reverse()) // API returns desc
        // Po wylogowaniu albo zatrzymaniu realtime strona jest nieaktualna.
        if (epoch !== realtimeEpoch) return
        // Spóźniona odpowiedź starszego żądania nie nadpisze listy, którą nowsze już zastosowało.
        if (load.applied > requestId) return
        load.applied = requestId
        // #757: lista mogła się zmienić w trakcie odszyfrowania - czytamy ją dopiero teraz.
        const existing = messagesByRoom.value[roomId] || []
        if (opts.before) {
          messagesByRoom.value[roomId] = mergeOlder(existing, incoming)
        } else {
          const pageOldest = incoming.length ? createdTime(incoming[0]?.created) : undefined
          const morePages = res.data.totalPages > 1
          // #757: ta sama reguła co dociąg. Przeładowanie zostawia bez potwierdzenia na stronie
          // tylko zmiany realtime i kopie lokalne, więc wiersz usunięty na serwerze (albo stary
          // cache z IndexedDB) znika.
          messagesByRoom.value[roomId] = mergeCaughtUp({
            current: existing,
            fetched: incoming,
            isLocalCopy,
            changedDuringCatchUp: changed,
            keepCurrent: (m) =>
              changed.has(m.id) && (!morePages || withinFetchedPage(createdTime(m.created), pageOldest)),
          })
          // Lista wraca do najnowszych 30 — starsze strony trzeba będzie dociągnąć od nowa.
          olderExhaustedByRoom.value = { ...olderExhaustedByRoom.value, [roomId]: false }
          // #715: świeża najnowsza strona unieważnia kotwicę dociągu; offline liczymy ją od nowa.
          forgetCatchUpAnchor(roomId)
          if (!realtimeConnected.value) rememberCatchUpAnchor(roomId)
          void persistRoom(roomId)
        }
      }
    } finally {
      if (changes) endRealtimeChanges(roomId, changes)
      // Wskaźnik zdejmuje dopiero ostatnie otwarte wczytanie pokoju.
      load.open -= 1
      if (!load.open) loadingMessages.value[roomId] = false
    }
  }

  const OLDER_PAGE = 30

  /**
   * ADR-0063 (wyszukiwanie): jedna starsza strona przed najstarszą wiadomością z serwera.
   * Koniec historii ustawia tylko udana, niepełna strona — błąd sieci go nie ustawia.
   */
  const loadOlderMessages = async (roomId: string): Promise<{ ok: boolean; added: number }> => {
    const list = messagesByRoom.value[roomId] || []
    const oldest = list.find((m) => !String(m.id).startsWith('tmp_'))
    if (!oldest?.created) {
      olderExhaustedByRoom.value = { ...olderExhaustedByRoom.value, [roomId]: true }
      return { ok: true, added: 0 }
    }
    const res = await getRepos().messages.list(roomId, { perPage: OLDER_PAGE, before: oldest.created })
    if (!res.ok) {
      noteChatOff(res.error)
      return { ok: false, added: 0 }
    }
    const items = res.data.items as UiMessage[]
    const incoming = await decryptForRoom(roomId, [...items].reverse())
    const current = messagesByRoom.value[roomId] || []
    // Pełne przeładowanie w trakcie żądania podmieniło listę — ta strona nie pasuje już do początku.
    if (current.find((m) => !String(m.id).startsWith('tmp_'))?.id !== oldest.id) return { ok: true, added: 0 }
    const ids = new Set(current.map((m) => m.id))
    const added = incoming.filter((m) => !ids.has(m.id)).length
    messagesByRoom.value[roomId] = mergeOlder(current, incoming)
    // Metadane serwera, nie liczba rekordów po filtrze klienta (pominięty uszkodzony rekord).
    if (res.data.totalPages <= 1) {
      olderExhaustedByRoom.value = { ...olderExhaustedByRoom.value, [roomId]: true }
    }
    return { ok: true, added }
  }

  const ensureRoom = async (roomId: string): Promise<ChatRoom | null> => {
    const owner = session.userId
    const existing = rooms.value.find((r) => r.id === roomId)
    if (existing) return existing
    if (!rooms.value.length && activePilgrimageId.value) {
      await loadRooms()
      const afterLoad = rooms.value.find((r) => r.id === roomId)
      if (afterLoad) return afterLoad
    }
    const roomsRepo = getRepos().rooms as {
      get?: (id: string) => Promise<{ ok: boolean; data?: ChatRoom }>
    }
    if (typeof roomsRepo.get === 'function') {
      const res = await roomsRepo.get(roomId)
      if (session.userId !== owner) return null
      if (res.ok && res.data) {
        if (!rooms.value.some((r) => r.id === res.data!.id)) {
          rooms.value.push(res.data)
        }
        return res.data
      }
    }
    return null
  }

  /** #763: wiadomość tekstowa od wysłania do potwierdzenia. Ponowienie używa tych samych danych. */
  interface OutgoingText {
    roomId: string
    body: string
    replyTo?: string
    mentions: string[]
    /** #756: jeden klucz na wiadomość - serwer odrzuci duplikat także przy „Ponów". */
    idempotencyKey: string
    ownerId: string
    cipher?: Awaited<ReturnType<ChatE2ee['encrypt']>>
    queueId?: string
  }
  const outgoing = new Map<string, OutgoingText>()
  let watchingQueue = false

  const localCopy = (roomId: string, tempId: string): UiMessage | undefined =>
    (messagesByRoom.value[roomId] || []).find((m) => m._tempId === tempId)

  const markOutgoing = (tempId: string, state: MsgState): void => {
    const item = localCopy(outgoing.get(tempId)?.roomId ?? '', tempId)
    if (item) item._state = state
  }

  /** Stan z kolejki: serwer odmówił albo ktoś ponowił wpis z banera. */
  const syncOutgoing = async (): Promise<void> => {
    const entries = await writeQueue.list()
    for (const [tempId, out] of outgoing) {
      const entry = entries.find(({ id }) => id === out.queueId)
      if (entry) markOutgoing(tempId, entry.state === 'failed' ? 'failed' : 'queued')
    }
  }

  /**
   * Serwer ma wiadomość pod `id`: kopia lokalna staje się jej wierszem, a gdy wiersz już jest
   * na liście (zdarzenie na żywo było szybsze), znika.
   */
  const confirmOutgoing = (tempId: string, id: string, row?: UiMessage): void => {
    const roomId = outgoing.get(tempId)?.roomId
    if (!roomId) return
    outgoing.delete(tempId)
    // #757: odpowiedź serwera to zmiana w trakcie żądania - pobrana strona nie może jej cofnąć.
    noteRealtimeChange(roomId, id)
    const list = messagesByRoom.value[roomId] || []
    const live = list.findIndex((m) => m.id === id)
    const copy = list.findIndex((m) => m._tempId === tempId)
    if (live >= 0) {
      if (row) list[live] = row
      if (copy >= 0) list.splice(copy, 1)
    } else if (copy >= 0) {
      list[copy] = row ?? { ...list[copy]!, id, _tempId: undefined, _state: 'sent' }
    }
    void persistRoom(roomId)
  }

  const watchQueue = (): void => {
    if (watchingQueue) return
    watchingQueue = true
    writeQueue.subscribe(() => void syncOutgoing().catch(() => undefined))
    onQueuedMessageSent((idempotencyKey, id) => {
      for (const [tempId, out] of outgoing) {
        if (out.idempotencyKey === idempotencyKey) confirmOutgoing(tempId, id)
      }
    })
  }

  const queueOutgoing = async (tempId: string, out: OutgoingText, payload: Record<string, unknown>) => {
    try {
      watchQueue()
      out.queueId = await writeQueue.enqueue({
        kind: 'chat.message.send',
        payload,
        ownerId: out.ownerId,
        idempotencyKey: out.idempotencyKey,
      })
      markOutgoing(tempId, 'queued')
      // Błąd przy działającej sieci: kolejka próbuje od razu i sama planuje następną próbę.
      if (navigator.onLine) void writeQueue.flush(out.ownerId).catch(() => undefined)
      return { ok: true as const, data: localCopy(out.roomId, tempId)! }
    } catch (cause) {
      markOutgoing(tempId, 'failed')
      const message = cause instanceof Error ? cause.message : 'Nie udało się zapisać wiadomości.'
      return { ok: false as const, error: { kind: 'unknown' as const, message, retryable: false } }
    }
  }

  const roomMissing = () => ({
    ok: false as const,
    error: { kind: 'not_found' as const, message: 'Nie znaleziono pokoju czatu.', retryable: false },
  })
  // ADR-0117: pielgrzymka wyłączyła czat - to nie brak sieci ani klucza, więc nie próbujemy szyfrować.
  const pilgrimageChatOff = () => ({
    ok: false as const,
    error: { kind: 'forbidden' as const, message: pilgrimageChatOffMessage(), retryable: false },
  })

  /** #768: konto zmieniło się w trakcie wysyłania - tekst poprzedniej osoby nie wychodzi z nowego. */
  const currentOwner = (): string => session.userId ?? 'anon'
  const isForeign = (out: { ownerId: string }): boolean => out.ownerId !== currentOwner()

  /** Wspólna droga pierwszej wysyłki i „Ponów". `undefined`: konto się zmieniło, nic nie wysłano. */
  const deliverText = async (tempId: string, out: OutgoingText) => {
    const { roomId, body } = out
    const room = await ensureRoom(roomId)
    if (isForeign(out)) return undefined
    if (!room) {
      markOutgoing(tempId, 'failed')
      return roomMissing()
    }
    await e2ee.ensureRoom(roomId)
    if (isForeign(out)) return undefined
    if (groupFeatures.pilgrimageChatDisabled) {
      markOutgoing(tempId, 'failed')
      return pilgrimageChatOff()
    }
    // ADR-0060: tekst nigdy nie opuszcza urządzenia jawnie — do kolejki i na serwer idzie szyfrogram.
    try {
      const fresh = await getE2ee()?.encrypt(roomId, body)
      // Ponowienie zachowuje szyfrogram, chyba że klucz pokoju się zmienił: stary serwer odrzuci.
      if (fresh && fresh.keyVersion !== out.cipher?.keyVersion) out.cipher = fresh
    } catch {
      /* brak klucza pokoju: niżej */
    }
    if (isForeign(out)) return undefined
    const { cipher } = out
    if (!cipher) {
      markOutgoing(tempId, 'failed')
      return e2eeError(true)
    }
    const copy = localCopy(roomId, tempId)
    if (copy) {
      copy.ciphertext = cipher.ciphertext
      copy.iv = cipher.iv
      copy.keyVersion = cipher.keyVersion
      copy.pilgrimage = room.pilgrimage
      copy.group = room.group
      copy.dmParticipants = room.dmParticipants
    }
    const payload = {
      room: roomId,
      body: '',
      ciphertext: cipher.ciphertext,
      iv: cipher.iv,
      key_version: cipher.keyVersion,
      type: 'text',
      pilgrimage: room.pilgrimage,
      group: room.group || '',
      reply_to: out.replyTo || '',
      mentions: out.mentions,
    }
    if (!navigator.onLine) return queueOutgoing(tempId, out, payload)

    const res = await getRepos().messages.sendText({
      room: roomId,
      cipher,
      pilgrimage: room.pilgrimage,
      group: room.group,
      replyTo: out.replyTo,
      mentions: out.mentions,
      idempotencyKey: out.idempotencyKey,
    })
    if (res.ok) {
      confirmOutgoing(tempId, res.data.id, { ...res.data, body, _state: 'sent' })
      room.lastMessageAt = res.data.created || new Date().toISOString()
      return res
    }
    if (isChatOffError(res.error)) {
      // ADR-0117: odmowa nie jest sukcesem - kopia zostaje oznaczona jako failed
      // (widoczna tylko do wyjścia z pokoju), a flaga pielgrzymki pozwala
      // strażnikowi tras wyprowadzić z czatu. Widok pokazuje jeden komunikat.
      noteChatOff(res.error)
    } else if (res.error.retryable || res.error.status === 409) {
      // 409: serwer jeszcze zapisuje poprzednią próbę z tym samym kluczem. Kolejka zapyta ponownie.
      return queueOutgoing(tempId, out, payload)
    }
    markOutgoing(tempId, 'failed')
    return res
  }

  const sendText = async (roomId: string, body: string, opts?: { replyTo?: string; mentions?: string[] }) => {
    // Kopia od razu na ekranie: pokój i jego klucz mogą się pobierać długo (#763).
    const room = rooms.value.find((r) => r.id === roomId)
    const tempId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2)}`
    const replyMsg = opts?.replyTo
      ? (messagesByRoom.value[roomId] || []).find((m) => m.id === opts.replyTo)
      : undefined
    if (!messagesByRoom.value[roomId]) messagesByRoom.value[roomId] = []
    messagesByRoom.value[roomId].push({
      id: tempId,
      _tempId: tempId,
      _state: navigator.onLine ? 'sending' : 'queued',
      room: roomId,
      author: session.userId || '',
      authorName: session.user?.name || 'Ja',
      body,
      type: 'text',
      attachments: [],
      linkUrls: [],
      pilgrimage: room?.pilgrimage ?? '',
      group: room?.group,
      dmParticipants: room?.dmParticipants ?? [],
      replyTo: opts?.replyTo,
      replyAuthorName: replyMsg?.authorName,
      replyPreview: replyMsg?.body?.slice(0, 120),
      mentions: opts?.mentions || [],
      created: new Date().toISOString(),
    })
    const out: OutgoingText = {
      roomId,
      body,
      replyTo: opts?.replyTo,
      mentions: opts?.mentions || [],
      idempotencyKey: newIdempotencyKey(),
      ownerId: session.userId ?? 'anon',
    }
    outgoing.set(tempId, out)
    return deliverText(tempId, out)
  }

  /** „Ponów" przy „Nie wysłano" (#763): ta sama wiadomość i ten sam klucz, więc nie powstaje druga. */
  const retryText = async (tempId: string) => {
    const out = outgoing.get(tempId)
    const copy = localCopy(out?.roomId ?? '', tempId)
    // Drugie dotknięcie w trakcie ponowienia nic nie robi.
    if (!out || copy?._state !== 'failed') return undefined
    copy._state = 'sending'
    // Od teraz stan prowadzi ponowienie, a nie stary wpis w kolejce.
    const { queueId } = out
    out.queueId = undefined
    const res = await deliverText(tempId, out)
    // Odrzucony wpis to jedyna kopia na telefonie: znika dopiero, gdy wiadomość wyszła albo znów czeka.
    if (!res?.ok) out.queueId ??= queueId
    else if (queueId) await writeQueue.discard(queueId).catch(() => undefined)
    return res
  }

  const sendFiles = async (
    roomId: string,
    files: File[],
    _type: 'image' | 'video' | 'audio' | 'file',
    body = '',
    opts?: { replyTo?: string; mentions?: string[] },
  ) => {
    const ownerId = currentOwner()
    const room = await ensureRoom(roomId)
    if (!room) {
      return {
        ok: false as const,
        error: { kind: 'not_found' as const, message: 'Nie znaleziono pokoju czatu.', retryable: false },
      }
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { ok: false as const, error: { kind: 'network', message: 'Brak połączenia', retryable: true } }
    }
    // ADR-0062: pliki i podpis szyfrowane na urządzeniu; serwer dostaje tylko `file<i>.bin`,
    // a nazwy, typy i klucze plików są w kopercie szyfrogramu (rodzaj pliku też: `type` z koperty).
    await e2ee.ensureRoom(roomId)
    // ADR-0117: pielgrzymka wyłączyła czat - odmowa zamiast pozornego problemu z kluczem.
    if (groupFeatures.pilgrimageChatDisabled) {
      return {
        ok: false as const,
        error: { kind: 'forbidden' as const, message: pilgrimageChatOffMessage(), retryable: false },
      }
    }
    let cipher: Awaited<ReturnType<ChatE2ee['encrypt']>>
    let sealed: Awaited<ReturnType<typeof sealAttachments>>
    try {
      const engine = getE2ee()
      if (!engine) return e2eeError(false)
      sealed = await sealAttachments(files, makeChatThumbnail)
      cipher = await engine.encrypt(roomId, body, sealed.files)
    } catch {
      return e2eeError(true)
    }
    // Wylogowanie w trakcie szyfrowania: pliki tej osoby nie idą z konta następnej (#810).
    if (isForeign({ ownerId })) return e2eeError(false)
    const res = await getRepos().messages.sendWithFiles({
      room: roomId,
      body: '',
      cipher,
      type: 'file',
      pilgrimage: room.pilgrimage,
      group: room.group,
      replyTo: opts?.replyTo,
      mentions: opts?.mentions,
      files: sealed.uploads,
    })
    if (isForeign({ ownerId })) return res
    if (!res.ok) noteChatOff(res.error)
    if (res.ok) {
      // #757: odpowiedź POST to zmiana w trakcie żądania - pobrana strona nie może jej cofnąć.
      noteRealtimeChange(roomId, res.data.id)
      if (!messagesByRoom.value[roomId]) messagesByRoom.value[roomId] = []
      const exists = messagesByRoom.value[roomId].some((m) => m.id === res.data.id)
      if (!exists)
        messagesByRoom.value[roomId].push({
          ...res.data,
          body,
          encryptedFiles: sealed.files,
          _state: 'sent',
        })
      room.lastMessageAt = res.data.created || new Date().toISOString()
      void persistRoom(roomId)
    }
    return res
  }

  /**
   * #715: najwięcej stron wstecz przy dociąganiu jednego pokoju. Dalej lista zastępuje się
   * najnowszą stroną, bo dociąganie setek wiadomości to seria żądań i reakcji.
   */
  const CATCH_UP_MAX_PAGES = 5
  /** #715: odstępy ponowień nieudanej strony; po nich kotwica czeka na następne połączenie. */
  const CATCH_UP_RETRY_MS = [2000, 5000, 15000]
  /** #715: reakcje dociągane tylko dla najnowszej strony i najwyżej tyle żądań naraz. */
  const CATCH_UP_REACTIONS_CONCURRENCY = 4

  /** #715: czas wiadomości jako liczba - `created` bywa ISO (T) albo tekstem PocketBase (spacja). */
  const createdTime = (value?: string): number => {
    const time = Date.parse(String(value ?? ''))
    return Number.isNaN(time) ? 0 : time
  }

  /**
   * #757: czy wiersz mieści się w pobranej stronie? Wiersz starszy od niej zostawiłby dziurę,
   * której nie da się już dociągnąć (starsze strony idą tylko wstecz od najstarszego wiersza).
   */
  const withinFetchedPage = (created: number, pageOldest?: number): boolean =>
    pageOldest === undefined || created >= pageOldest

  /** Pokój otwarty teraz (trasa `chat-room`); poza pokojem pusty identyfikator. */
  const openRoomId = (): string => {
    const route = router.currentRoute.value
    return route.name === 'chat-room' ? String(route.params.roomId || '') : ''
  }

  /**
   * #715: kotwica dociągu na pokój - najnowsza znana wiadomość serwera z chwili utraty połączenia.
   * Trzymana, dopóki dociąg połączy listę (albo ją zastąpi); `has` odróżnia brak kotwicy od pustej listy.
   */
  const catchUpAnchors = new Map<string, string | undefined>()
  /**
   * #715, #757: zmiany realtime w trakcie żądań - każdy otwarty przebieg ma własny zbiór.
   * Wspólny zbiór z licznikiem dzierżaw gubił zmiany, gdy jedno z żądań kończyło się wcześniej.
   */
  const realtimeChangesByRoom = new Map<string, Set<Set<string>>>()
  /** #715: reakcje już zamówione w dociągu - drugi przebieg ich nie powtarza. */
  const catchUpReactions = new Set<string>()

  const rememberCatchUpAnchor = (roomId: string): void => {
    if (!roomId || catchUpAnchors.has(roomId)) return
    const list = messagesByRoom.value[roomId] || []
    catchUpAnchors.set(roomId, [...list].reverse().find((m) => !isLocalCopy(m))?.id)
  }

  /** Kotwica po udanym wczytaniu najnowszej strony jest nieaktualna - następna liczy się od nowa. */
  const forgetCatchUpAnchor = (roomId: string): void => {
    catchUpAnchors.delete(roomId)
  }

  /** Zmiana realtime w trakcie żądania: pobrana strona nie nadpisze tej wiadomości. */
  const noteRealtimeChange = (roomId: string, messageId: string): void => {
    for (const changed of realtimeChangesByRoom.get(roomId) ?? []) changed.add(messageId)
  }

  /** Otwiera własny zbiór zmian dla pokoju; zwraca go do przekazania scalaniu. */
  const beginRealtimeChanges = (roomId: string): Set<string> => {
    const changed = new Set<string>()
    const open = realtimeChangesByRoom.get(roomId)
    if (open) open.add(changed)
    else realtimeChangesByRoom.set(roomId, new Set([changed]))
    return changed
  }

  /** Kończy śledzenie: zbiór znika, gdy nie trzyma go już żadne żądanie. */
  const endRealtimeChanges = (roomId: string, changed: Set<string>): void => {
    const open = realtimeChangesByRoom.get(roomId)
    if (!open) return
    open.delete(changed)
    if (!open.size) realtimeChangesByRoom.delete(roomId)
  }

  /** Przerwanie oczekiwania na ponowienie: nowe połączenie albo stopRealtime kończy czekanie od razu. */
  let catchUpRetryAbort: (() => void) | null = null

  /** Czeka przed ponowieniem strony; `false`, gdy dociąg stracił aktualność (epoch albo inny pokój). */
  const waitCatchUpRetry = (ms: number, stale: () => boolean): Promise<boolean> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => {
        catchUpRetryAbort = null
        resolve(!stale())
      }, ms)
      catchUpRetryAbort = () => {
        clearTimeout(timer)
        catchUpRetryAbort = null
        resolve(false)
      }
    })

  /** Reakcje najnowszej strony, najwyżej `CATCH_UP_REACTIONS_CONCURRENCY` żądań naraz. */
  const loadCatchUpReactions = async (messages: UiMessage[], stale: () => boolean): Promise<void> => {
    // Znane reakcje też odświeżamy: w przerwie mogły dojść zdarzenia, których nie widzieliśmy.
    // `catchUpReactions` chroni przed powtarzaniem w tej samej sesji realtime.
    const ids = messages.map((m) => m.id).filter((id) => !id.startsWith('tmp_') && !catchUpReactions.has(id))
    for (const id of ids) catchUpReactions.add(id)
    let next = 0
    const worker = async (): Promise<void> => {
      while (next < ids.length) {
        // Po stopRealtime dociąg jest nieaktualny - pracownicy kończą bez nowych żądań.
        if (stale()) return
        await loadReactions(ids[next++]!)
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(CATCH_UP_REACTIONS_CONCURRENCY, ids.length) }, () => worker()),
    )
  }

  /**
   * #715: dociąga otwarty pokój po ponownym połączeniu. Strony idą wstecz od kotwicy z chwili
   * utraty połączenia, więc wiadomości z przerwy (także live w trakcie) nie przesuwają punktu
   * startu i nie zostawiają dziury. Gdy serwer nie łączy w limicie stron, lista zastępuje się
   * najnowszą stroną jak przy otwarciu pokoju; starsze wczytuje się przyciskiem w panelu
   * wyszukiwania (tylko web), nie przewijaniem.
   */
  const catchUpRoom = async (roomId: string, epoch: number): Promise<void> => {
    rememberCatchUpAnchor(roomId)
    const anchorId = catchUpAnchors.get(roomId)
    const changed = beginRealtimeChanges(roomId)
    // #757: dociąg bierze numer z tej samej sekwencji co wczytania pokoju - wczytanie
    // rozpoczęte przed nim nie cofnie dociągniętych wierszy.
    const load = messagesLoad(roomId)
    const requestId = ++load.requested
    const stale = (): boolean => epoch !== realtimeEpoch || openRoomId() !== roomId || chatDisabled()
    const pagesNewestFirst: UiMessage[][] = []
    let bridged = false
    /** Ostatnia strona historii: dociągnięte strony to cała dostępna historia, także bez kotwicy. */
    let reachedEnd = false
    let before: string | undefined
    let retry = 0
    try {
      while (pagesNewestFirst.length < CATCH_UP_MAX_PAGES && !bridged) {
        if (stale()) return
        const res = await getRepos().messages.list(roomId, { perPage: 30, before })
        if (stale()) return
        if (!res.ok) {
          noteChatOff(res.error)
          if (!res.error.retryable || retry >= CATCH_UP_RETRY_MS.length) return
          // Kotwica zostaje: ponowienie (albo następne połączenie) rusza z tego samego miejsca.
          if (!(await waitCatchUpRetry(CATCH_UP_RETRY_MS[retry++]!, stale))) return
          continue
        }
        retry = 0
        const items = res.data.items // API zwraca malejąco
        pagesNewestFirst.push(await decryptForRoom(roomId, [...items].reverse()))
        // Pusta kotwica (pokój bez wiadomości przy utracie) nie dowodzi połączenia po jednej stronie.
        bridged = anchorId !== undefined && items.some((m) => m.id === anchorId)
        if (bridged) break
        const oldest = items[items.length - 1]?.created
        if (res.data.totalPages <= 1 || !oldest) {
          reachedEnd = true
          break
        }
        // API filtruje ścisłym `created <` i sortuje tylko po czasie, więc kolejna wiadomość
        // z tym samym czasem może wypaść za granicą strony - kursor zawsze obejmuje tę chwilę
        // (+1 ms). Powtórzony wiersz scala się po id, a powtórzona strona kończy dociąg.
        const next = new Date(Date.parse(oldest) + 1).toISOString()
        if (next === before) break
        before = next
      }
    } finally {
      endRealtimeChanges(roomId, changed)
    }
    if (stale() || !pagesNewestFirst.length) return
    // Nowsze wczytanie już zastosowało swoją listę - dociągnięta strona jest starsza.
    // Pomijamy wtedy tylko zapisy listy, kotwicy i końca historii; klucze, obecność,
    // ankiety, piny i reakcje odświeżamy dalej.
    const superseded = load.applied > requestId
    if (!superseded) load.applied = requestId
    const current = messagesByRoom.value[roomId] || []
    const newestPage = pagesNewestFirst[0]!
    // Połączenie albo cała historia: dociągnięta historia. Zastąpienie: najnowsza strona,
    // kopie lokalne, wiadomości zmienione przez realtime i te nowsze od pobranej strony.
    const complete = bridged || reachedEnd
    const fetched = complete ? pagesNewestFirst.slice().reverse().flat() : newestPage
    const newestFetched = newestPage[newestPage.length - 1]
    const oldestFetched = newestPage[0]
    // Strona obejmuje [najstarszy, najnowszy]; wiersz starszy od niej zostawiłby dziurę,
    // której nie da się już dociągnąć (starsze strony idą tylko wstecz od najstarszego).
    const pageOldest = createdTime(oldestFetched?.created)
    const pageNewest = createdTime(newestFetched?.created)
    const keepAfterReplace = (m: UiMessage): boolean => {
      if (isLocalCopy(m)) return true
      if (!oldestFetched) return changed.has(m.id)
      const created = createdTime(m.created)
      return withinFetchedPage(created, pageOldest) && (changed.has(m.id) || created >= pageNewest)
    }
    const base = bridged ? current : current.filter(keepAfterReplace)
    const merged = mergeCaughtUp({
      current: base,
      fetched,
      isLocalCopy,
      changedDuringCatchUp: changed,
    })
    // Bez zmian merge zwraca tę samą tablicę - wtedy nie podmieniamy stanu.
    if (!superseded && merged !== current) messagesByRoom.value[roomId] = merged
    if (!superseded) forgetCatchUpAnchor(roomId)
    if (!superseded && !bridged) {
      olderExhaustedByRoom.value = { ...olderExhaustedByRoom.value, [roomId]: false }
    }
    void persistRoom(roomId)
    // To samo co live handler: nowa wersja klucza, sprawdzenie obecności i ankiety -
    // żądania raz na pokój, nie raz na wiadomość.
    const roomsNeedingKeys = new Set<string>()
    const roomsNeedingAttendance = new Set<string>()
    for (const m of fetched) {
      // Plik bez podpisu ma puste body, ale klucz przyszedł w kopercie - to nie brak klucza.
      if (m.ciphertext && !m.body && !m.encryptedFiles?.length) roomsNeedingKeys.add(m.room)
      if (m.systemKind === 'attendance') roomsNeedingAttendance.add(m.room)
      if (m.type === 'poll' && m.poll) void loadPoll(m.poll)
    }
    for (const room of roomsNeedingKeys) void e2ee.ensureRoom(room)
    for (const room of roomsNeedingAttendance) void loadAttendance(room)
    void loadPins(roomId)
    // Reakcje tylko dla najnowszej strony: dociąg 300 wiadomości nie wyśle 300 żądań.
    await loadCatchUpReactions(newestPage, stale)
  }

  /** #715: jeden przebieg dociągu - lista pokoi, potem otwarty pokój. */
  const catchUpOnce = async (epoch: number): Promise<void> => {
    if (epoch !== realtimeEpoch || chatDisabled()) return
    // Kotwica przed `loadRooms`: wiadomość live z trakcie wczytywania listy nie może stać się punktem startu.
    rememberCatchUpAnchor(openRoomId())
    await loadRooms()
    const roomId = openRoomId()
    if (roomId && epoch === realtimeEpoch && !chatDisabled()) await catchUpRoom(roomId, epoch)
  }

  const runCatchUp = async (epoch: number): Promise<void> => {
    // Reakcje należą do jednego dociągu: każdy przebieg odświeża je od nowa, a przebieg
    // oczekujący (ta sama pętla) nie powtarza już zamówionych.
    catchUpReactions.clear()
    do {
      catchUpPending = false
      try {
        await catchUpOnce(epoch)
      } catch {
        // Dociąg jest pomocniczy: błąd nie przerywa czatu, a następne ponowne połączenie spróbuje znowu.
      }
    } while (catchUpPending && epoch === realtimeEpoch && !chatDisabled())
  }

  /**
   * #715: po ponownym połączeniu z udaną subskrypcją (realtime wywołuje to tylko przy drugim i kolejnym
   * połączeniu). Przy wyłączonym czacie nic nie dociągamy. Kolejne ponowienia w trakcie tylko ustawiają
   * jeden oczekujący przebieg.
   */
  const catchUpAfterReconnect = (): void => {
    if (chatDisabled()) {
      // Wyłączony czat: oczekujące ponowienie nie zostaje z timerem ani nie wyśle żądania.
      catchUpRetryAbort?.()
      return
    }
    if (catchUpRun) {
      catchUpPending = true
      // Nowe połączenie nie czeka na koniec odstępu: przebieg kończy się, a oczekujący startuje od kotwicy.
      catchUpRetryAbort?.()
      return
    }
    const run: Promise<void> = runCatchUp(realtimeEpoch).finally(() => {
      if (catchUpRun === run) catchUpRun = null
    })
    catchUpRun = run
  }

  const ensureRealtime = () => {
    // Bez sesji połączenie nic nie dostanie, a zajęłoby miejsce połączeniu po zalogowaniu.
    if (chatDisabled() || realtime || !session.userId) return
    realtimeEverConnected = false
    realtime = new RealtimeClient({
      baseUrl: sessionClient.url,
      getToken: () => sessionClient.authToken,
      // ADR-0117: 403 (np. wyłączony czat) to brak dostępu, nie utrata sesji.
      // Wylogowuje tylko 401; wygasły token i tak zgłosi zwykłe API.
      onUnauthorized: (status: number) => {
        if (status === 403) {
          // Klient po 403 sam się zatrzymuje - zwalniamy referencję, żeby po
          // ponownym włączeniu czatu `ensureRealtime` mógł zacząć od nowa.
          realtime = null
          return
        }
        session.logout()
      },
      onStatusChange: (connected) => {
        realtimeConnected.value = connected
        // #715: kotwica liczona przy utracie połączenia, zanim cokolwiek nowego dojdzie do listy.
        // Pierwsze `online` tego klienta nic nie liczy: inaczej stara kotwica czekałaby na pierwszą
        // prawdziwą utratę i dociąg cofałby się przez wiadomości odebrane live. Start offline
        // liczy kotwicę przy zgłoszonej utracie, a wczytanie listy offline - samo.
        if (!connected || realtimeEverConnected) rememberCatchUpAnchor(openRoomId())
        if (connected) realtimeEverConnected = true
      },
      onReconnected: () => catchUpAfterReconnect(),
      // Wiadomość wysłana między wczytaniem strony a subskrypcją nie przyszła żadną z dróg.
      onFirstSubscribed: () => {
        const roomId = openRoomId()
        if (!roomId || chatDisabled()) return
        // Po przeładowaniu wiadomości dociągamy też ankiety i piny: ankieta z przerwy nie ma karty (#810).
        void loadMessages(roomId).then(() => {
          for (const m of messagesByRoom.value[roomId] ?? []) {
            if (m.type === 'poll' && m.poll) void loadPoll(m.poll)
          }
          void loadPins(roomId)
        })
      },
    })
    realtime.subscribe('chat_messages', async (ev) => {
      const epoch = realtimeEpoch
      const decoded = toChatMessage(ev.record)
      if (ev.action === 'create' || ev.action === 'update') {
        if (!decoded.ok || !decoded.data.room) return
        const msg = (await decryptForRoom(decoded.data.room, [decoded.data]))[0]!
        if (epoch !== realtimeEpoch) return
        // #715: zmiana live w trakcie dociągu - pobrana strona nie nadpisze tej wiadomości.
        noteRealtimeChange(msg.room, msg.id)
        // Nowa wersja klucza (rotacja) mogła jeszcze do nas nie dotrzeć — dociągnij klucze pokoju.
        if (msg.ciphertext && !msg.body) void e2ee.ensureRoom(msg.room)
        if (!messagesByRoom.value[msg.room]) messagesByRoom.value[msg.room] = []
        const list = messagesByRoom.value[msg.room]!
        let i = list.findIndex((m) => m.id === msg.id)
        // Własna wiadomość z SSE przed odpowiedzią POST zastępuje kopię tymczasową (ten sam szyfrogram).
        if (i < 0 && msg.ciphertext) i = list.findIndex((m) => !!m._tempId && samePendingCopy(m, msg))
        const tempId = list[i]?._tempId
        if (tempId) outgoing.delete(tempId)
        if (i >= 0) list[i] = { ...msg, _state: 'sent' }
        else list.push({ ...msg, _state: 'sent' })
        const room = rooms.value.find((r) => r.id === msg.room)
        if (room) room.lastMessageAt = msg.created || room.lastMessageAt
        if (msg.type === 'poll' && msg.poll) void loadPoll(msg.poll)
        if (msg.systemKind === 'attendance') {
          void loadAttendance(msg.room)
          if (ev.action === 'create' && msg.author !== session.userId) {
            const title = String(msg.systemMeta?.title || msg.body || 'Sprawdź obecność')
            notifyLater({
              type: 'info',
              message: `Rozpoczęto sprawdzanie obecności: ${title}`,
              timeout: 6000,
            })
            if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
              try {
                new Notification('Sprawdzanie obecności', { body: title })
              } catch {
                /* powiadomienie systemowe opcjonalne */
              }
            }
          }
        }
        void persistRoom(msg.room)
      }
      if (ev.action === 'delete') {
        const recObj = typeof ev.record === 'object' && ev.record !== null ? ev.record : null
        const id = decoded.ok
          ? decoded.data.id
          : recObj && 'id' in recObj && typeof recObj.id === 'string'
            ? recObj.id
            : ''
        const roomId = decoded.ok
          ? decoded.data.room
          : recObj && 'room' in recObj && typeof recObj.room === 'string'
            ? recObj.room
            : ''
        if (!roomId || !id) return
        noteRealtimeChange(roomId, id)
        const list = messagesByRoom.value[roomId] || []
        messagesByRoom.value[roomId] = list.filter((m) => m.id !== id)
        // #771: zapis na telefonie wciąż ma tę wiadomość - po jego wczytaniu znika drugi raz.
        await hydrateRoom(roomId)
        if (epoch !== realtimeEpoch) return
        messagesByRoom.value[roomId] = (messagesByRoom.value[roomId] || []).filter((m) => m.id !== id)
        void persistRoom(roomId)
      }
    })
    realtime.subscribe('chat_rooms', (_ev) => {
      void loadRooms()
    })
    // Zmiana wpisu obecnosci (potwierdzenie skanem) ma byc widoczna od razu
    // u sztabu, bez przeladowania pokoju. Subskrybujemy TYLKO wpisy - nie
    // sprawdzenia: rekord sprawdzenia zawiera token QR, a czytac go moga
    // wszyscy uczestnicy pielgrzymki, wiec realtime ujawnilby im token.
    realtime.subscribe('chat_attendance_entries', (ev) => {
      const rec = ev.record as { check?: string }
      const checkId = String(rec?.check || '')
      if (!checkId) return
      for (const check of Object.values(attendanceChecks.value)) {
        if (check.id === checkId) void loadAttendance(check.room)
      }
    })
    realtime.subscribe('chat_reactions', (ev) => {
      const rec = ev.record as { message?: string }
      if (rec?.message) void loadReactions(String(rec.message))
    })
    realtime.subscribe('chat_polls', (ev) => {
      const rec = ev.record as { id?: string }
      if (rec?.id) void loadPoll(String(rec.id))
    })
    realtime.subscribe('chat_poll_votes', (ev) => {
      const rec = ev.record as { poll?: string }
      if (rec?.poll) void loadPoll(String(rec.poll))
    })
    realtime.subscribe('chat_pins', (ev) => {
      const rec = ev.record as { room?: string }
      if (rec?.room) void loadPins(String(rec.room))
    })
    realtime.subscribe('chat_room_prefs', (_ev) => {
      void loadRoomPrefs()
    })
  }

  const stopRealtime = () => {
    realtimeEpoch += 1
    catchUpRun = null
    catchUpPending = false
    catchUpRetryAbort?.()
    realtime?.stop()
    realtime = null
    // Po zatrzymaniu kotwica i zamówione reakcje nie mają właściciela; nowa sesja zaczyna od nowa.
    // Otwarte zbiory zmian zwalniają same żądania w `finally` - czyszczenie ich tutaj
    // odcięłoby działające żądanie od dalszych zdarzeń.
    catchUpAnchors.clear()
    catchUpReactions.clear()
    realtimeConnected.value = false
  }

  const markRead = (roomId: string) => {
    const list = messagesByRoom.value[roomId] || []
    const last = list[list.length - 1]
    if (last?.created) unread.value[roomId] = last.created
    try {
      localStorage.setItem(`ordynariat:chat:read:${roomId}`, last?.created || new Date().toISOString())
    } catch {
      // brak localStorage
    }
  }

  const loadReactions = async (messageId: string) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    const res = await getRepos().reactions.listByMessage(messageId)
    if (res.ok) reactionsByMessage.value[messageId] = res.data
  }

  type ChoiceKind = 'chat.reaction.toggle' | 'chat.poll.vote'

  /** Własne wpisy kolejki pasujące do celu: opcja ankiety, cała ankieta albo emoji pod wiadomością. */
  const queuedFor = async (kind: ChoiceKind, target: Record<string, string>, owner: string) =>
    (await writeQueue.list()).filter(
      ({ kind: entryKind, ownerId, payload }) =>
        entryKind === kind &&
        ownerId === owner &&
        Object.entries(target).every(([key, value]) => (payload as Record<string, unknown>)?.[key] === value),
    )

  const dropQueued = async (entries: { id: string }[]): Promise<void> => {
    for (const entry of entries) await writeQueue.discard(entry.id)
  }

  /**
   * #762: odkłada wybór do kolejki i od razu pokazuje go na ekranie. Na cel zostaje jeden wpis,
   * ostatni - starszy ponowiony później przywróciłby cofnięty głos albo skasował nowy.
   */
  const queueChoice = async (
    kind: ChoiceKind,
    target: Record<string, string>,
    undo: boolean,
    show: (given: boolean) => void,
    ownerId: string,
    idempotencyKey?: string,
  ): Promise<void> => {
    try {
      const older = await queuedFor(kind, target, ownerId)
      await writeQueue.enqueue({
        kind,
        payload: { ...target, ...(undo ? { undo: true } : {}) },
        ownerId,
        idempotencyKey,
      })
      if (!isForeign({ ownerId })) show(!undo)
      await dropQueued(older)
    } catch {
      /* Pełna kolejka albo brak pamięci: ekran zostaje bez zmian, mówi o tym baner. */
    }
  }

  /**
   * Wspólna droga głosu i reakcji. Kierunek to przeciwieństwo stanu na ekranie. Gdy na wysłanie
   * czeka wcześniejszy wybór, nowy zastępuje go w kolejce zamiast iść obok niego do serwera.
   */
  const sendChoice = async <R extends { ok: boolean; error?: { retryable?: boolean } }>(choice: {
    kind: ChoiceKind
    target: Record<string, string>
    given: boolean
    show: (given: boolean) => void
    send: () => Promise<R>
    idempotencyKey?: string
  }): Promise<R | undefined> => {
    // Właściciel z chwili dotknięcia: po wylogowaniu w trakcie wybór czeka na tę samą osobę (#810).
    const ownerId = currentOwner()
    const queue = () =>
      queueChoice(choice.kind, choice.target, choice.given, choice.show, ownerId, choice.idempotencyKey)
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await queue()
      return undefined
    }
    const waiting = await queuedFor(choice.kind, choice.target, ownerId).catch(() => [])
    // Serwer pilnuje jednego głosu na ankietę, więc czekające cofnięcie A wstrzymuje też głos na B.
    const { poll } = choice.target
    const before = poll ? await queuedFor(choice.kind, { poll }, ownerId).catch(() => []) : waiting
    if (before.some((entry) => entry.state === 'queued')) {
      await queue()
      void writeQueue.flush(currentOwner()).catch(() => undefined)
      return undefined
    }
    if (isForeign({ ownerId })) {
      await queue()
      return undefined
    }
    const res = await choice.send()
    if (res.ok) await dropQueued(waiting).catch(() => undefined)
    else if (res.error?.retryable) await queue()
    return res
  }

  const toggleReaction = async (messageId: string, emoji: string) => {
    const uid = session.userId || ''
    if (!uid) return
    const isOwn = (r: ChatReaction): boolean => r.user === uid && r.emoji === emoji
    const res = await sendChoice({
      kind: 'chat.reaction.toggle',
      target: { message: messageId, emoji },
      given: (reactionsByMessage.value[messageId] || []).some(isOwn),
      show: (given) => {
        const others = (reactionsByMessage.value[messageId] || []).filter((r) => !isOwn(r))
        reactionsByMessage.value[messageId] = given
          ? [...others, { id: `queued:${emoji}`, message: messageId, user: uid, emoji }]
          : others
      },
      send: () => getRepos().reactions.toggle(messageId, emoji, uid),
    })
    if (res?.ok) await loadReactions(messageId)
    return res
  }

  const loadPoll = async (pollId: string) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    const [pollRes, votesRes] = await Promise.all([
      getRepos().polls.get(pollId),
      getRepos().polls.votes(pollId),
    ])
    if (pollRes.ok) polls.value[pollId] = pollRes.data
    else noteChatOff(pollRes.error)
    if (votesRes.ok) votesByPoll.value[pollId] = votesRes.data
    else noteChatOff(votesRes.error)
  }

  const votePoll = async (pollId: string, optionId: string) => {
    const uid = session.userId || ''
    if (!uid) return
    // #756: ten sam klucz dla pierwszego głosu i ponowienia z kolejki (brak unikalnego indeksu głosu).
    const idempotencyKey = newIdempotencyKey()
    const isOwn = (v: ChatPollVote): boolean => v.user === uid && v.optionId === optionId
    const given = (votesByPoll.value[pollId] || []).some(isOwn)
    const res = await sendChoice({
      kind: 'chat.poll.vote',
      target: { poll: pollId, optionId },
      given,
      show: (on) => {
        const others = (votesByPoll.value[pollId] || []).filter((v) => !isOwn(v))
        votesByPoll.value[pollId] = on
          ? [...others, { id: `queued:${optionId}`, poll: pollId, user: uid, optionId }]
          : others
      },
      send: () =>
        given
          ? getRepos().polls.unvote(pollId, optionId, uid)
          : getRepos().polls.vote(pollId, optionId, uid, idempotencyKey),
      idempotencyKey,
    })
    if (!res) return
    if (!res.ok) noteChatOff(res.error)
    if (res.ok || !res.error?.retryable) await loadPoll(pollId)
    return res
  }

  const createPoll = async (roomId: string, question: string, options: string[], multi = false) => {
    const room = rooms.value.find((r) => r.id === roomId)
    if (!room) return { ok: false as const, error: { kind: 'validation', message: 'Brak pokoju' } }
    const payload = {
      room: roomId,
      question,
      options: options.map((label, i) => ({ id: 'o' + (i + 1), label })),
      multi,
      pilgrimage: room.pilgrimage,
      group: room.group || '',
    }
    // #756: jeden klucz dla ankiety i jej wiadomości - ponowienie nie tworzy drugiej pary.
    const idempotencyKey = newIdempotencyKey()
    const ownerId = currentOwner()
    /** Czy ankieta czeka w kolejce; pełna kolejka albo brak pamięci to zwykły błąd wysłania. */
    const queuePoll = async (): Promise<boolean> => {
      try {
        await writeQueue.enqueue({ kind: 'chat.poll.create', payload, ownerId, idempotencyKey })
        return true
      } catch {
        return false
      }
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const queued = await queuePoll()
      return {
        ok: false as const,
        queued,
        error: { kind: 'network', message: 'Brak połączenia', retryable: true },
      }
    }
    const pollRes = await getRepos().polls.create({
      room: roomId,
      question,
      options: payload.options,
      multi,
      idempotencyKey,
    })
    if (!pollRes.ok) {
      if (!isForeign({ ownerId })) noteChatOff(pollRes.error)
      return pollRes.error?.retryable ? { ...pollRes, queued: await queuePoll() } : pollRes
    }
    // Wylogowanie po utworzeniu ankiety: jej wiadomość wyśle kolejka z konta tej osoby (#810).
    if (isForeign({ ownerId })) {
      await queuePoll()
      return undefined
    }
    try {
      const msgRes = await getRepos().messages.sendPollMessage({
        room: roomId,
        body: question,
        pollId: pollRes.data.id,
        pilgrimage: room.pilgrimage,
        group: room.group || '',
        idempotencyKey,
      })
      // Zmiana konta w trakcie żądania: cudza wiadomość nie trafia do listy ani cache,
      // ale nieudana czeka w kolejce swojego autora - inaczej ankieta zostaje bez wiadomości (#810).
      if (isForeign({ ownerId })) {
        if (!msgRes.ok && msgRes.error?.retryable) await queuePoll()
        return msgRes
      }
      if (!msgRes.ok) noteChatOff(msgRes.error)
      if (msgRes.ok) {
        const roomIdKey = roomId
        // #757: odpowiedź POST to zmiana w trakcie żądania - pobrana strona nie może jej cofnąć.
        noteRealtimeChange(roomIdKey, msgRes.data.id)
        // Realtime mógł już dodać tę wiadomość (SSE szybsze niż odpowiedź POST).
        const list = (messagesByRoom.value[roomIdKey] || []).filter((m) => m.id !== msgRes.data.id)
        messagesByRoom.value = { ...messagesByRoom.value, [roomIdKey]: [...list, msgRes.data as UiMessage] }
        try {
          await persistRoom(roomIdKey)
        } catch {
          /* ignore */
        }
      } else if (msgRes.error?.retryable) {
        return { ...msgRes, queued: await queuePoll() }
      }
      return msgRes
    } catch (e) {
      return { ok: false as const, error: { kind: 'unknown', message: String(e) } }
    }
  }

  const loadPins = async (roomId: string) => {
    if (!roomId || (typeof navigator !== 'undefined' && !navigator.onLine)) return
    const res = await getRepos().pins.listByRoom(roomId)
    if (res.ok) {
      pinsByRoom.value = { ...pinsByRoom.value, [roomId]: res.data }
    }
  }

  const createPin = async (
    roomId: string,
    opts: {
      kind: ChatPinKind
      title?: string
      body: string
      expiresPreset: ChatPinExpiryPreset
      eventAt?: string
      mapPoint?: string
      message?: string
    },
  ) => {
    const expiresAt = buildPinExpiresAt(opts.expiresPreset)
    const res = await getRepos().pins.create({
      room: roomId,
      kind: opts.kind,
      title: opts.title,
      body: opts.body,
      mapPoint: opts.mapPoint,
      message: opts.message,
      expiresAt: expiresAt || undefined,
      eventAt: opts.eventAt,
    })
    if (res.ok) {
      const cur = pinsByRoom.value[roomId] || []
      pinsByRoom.value = { ...pinsByRoom.value, [roomId]: [res.data, ...cur] }
    }
    return res
  }

  const updatePin = async (
    roomId: string,
    pinId: string,
    opts: {
      kind: ChatPinKind
      title?: string
      body: string
      expiresPreset: ChatPinExpiryPreset
      eventAt?: string
      mapPoint?: string
    },
  ) => {
    const expiresAt = buildPinExpiresAt(opts.expiresPreset)
    const res = await getRepos().pins.update(pinId, {
      kind: opts.kind,
      title: opts.title ?? '',
      body: opts.body,
      mapPoint: opts.mapPoint ?? null,
      expiresAt: expiresAt || null,
      eventAt: opts.eventAt ?? null,
    })
    if (res.ok) {
      pinsByRoom.value = {
        ...pinsByRoom.value,
        [roomId]: (pinsByRoom.value[roomId] || []).map((p) => (p.id === pinId ? res.data : p)),
      }
    }
    return res
  }

  const deletePin = async (roomId: string, pinId: string) => {
    const res = await getRepos().pins.remove(pinId)
    if (res.ok) {
      pinsByRoom.value = {
        ...pinsByRoom.value,
        [roomId]: (pinsByRoom.value[roomId] || []).filter((p) => p.id !== pinId),
      }
    }
    return res
  }

  /** ADR-0063: usunięcie wiadomości = nagrobek; lokalnie od razu, realtime rozsyła to samo innym. */
  const deleteMessage = async (messageId: string) => {
    const res = await getRepos().messages.remove(messageId)
    if (!res.ok) return res
    for (const [roomId, list] of Object.entries(messagesByRoom.value)) {
      const i = list.findIndex((m) => m.id === messageId)
      if (i < 0) continue
      // #757: usunięcie w trakcie żądania - pobrana strona nie wskrzesi wiadomości.
      noteRealtimeChange(roomId, messageId)
      list[i] = {
        ...list[i]!,
        body: '',
        ciphertext: undefined,
        iv: undefined,
        attachments: [],
        encryptedFiles: undefined,
        linkUrls: [],
        deletedAt: new Date().toISOString(),
        deletedBy: session.userId || undefined,
      }
      void persistRoom(roomId)
    }
    return res
  }

  /** ADR-0063: grupy wzmianek pokoju (`@tag`). */
  const loadMentionGroups = async (roomId: string) => {
    if (!roomId || (typeof navigator !== 'undefined' && !navigator.onLine)) return
    const res = await getRepos().mentionGroups.listByRoom(roomId)
    if (res.ok) mentionGroupsByRoom.value = { ...mentionGroupsByRoom.value, [roomId]: res.data }
  }

  const createMentionGroup = async (roomId: string, input: { tag: string; members: string[] }) => {
    const res = await getRepos().mentionGroups.create({ room: roomId, ...input })
    if (res.ok) {
      const cur = mentionGroupsByRoom.value[roomId] || []
      mentionGroupsByRoom.value = { ...mentionGroupsByRoom.value, [roomId]: [...cur, res.data] }
    }
    return res
  }

  const deleteMentionGroup = async (roomId: string, groupId: string) => {
    const res = await getRepos().mentionGroups.remove(groupId)
    if (res.ok) {
      mentionGroupsByRoom.value = {
        ...mentionGroupsByRoom.value,
        [roomId]: (mentionGroupsByRoom.value[roomId] || []).filter((g) => g.id !== groupId),
      }
    }
    return res
  }

  const loadRoomPrefs = async () => {
    const uid = session.userId
    if (!uid || (typeof navigator !== 'undefined' && !navigator.onLine)) return
    const res = await getRepos().prefs.listByUser(uid)
    if (res.ok) {
      const map: Record<string, ChatRoomPref> = {}
      for (const pref of res.data) {
        map[pref.room] = pref
      }
      prefsByRoom.value = map
    }
  }

  const toggleMute = async (roomId: string, muted: boolean) => {
    const uid = session.userId
    if (!uid) return
    const prev = prefsByRoom.value[roomId]
    prefsByRoom.value = {
      ...prefsByRoom.value,
      [roomId]: { ...(prev || { id: 'tmp', room: roomId, user: uid }), muted },
    }
    const res = await getRepos().prefs.setMuted(roomId, uid, muted)
    if (res.ok) {
      prefsByRoom.value = { ...prefsByRoom.value, [roomId]: res.data }
    } else if (prev) {
      prefsByRoom.value = { ...prefsByRoom.value, [roomId]: prev }
    }
    return res
  }

  const updateRoomPref = async (roomId: string, patch: { folder: string; color: ChatRoomColor | '' }) => {
    const uid = session.userId
    if (!uid) return
    const prev = prefsByRoom.value[roomId]
    prefsByRoom.value = {
      ...prefsByRoom.value,
      [roomId]: {
        ...(prev || { id: 'tmp', room: roomId, user: uid, muted: false }),
        folder: patch.folder,
        color: patch.color,
      },
    }
    const res = await getRepos().prefs.upsertPrefs(roomId, uid, patch)
    if (res.ok) {
      prefsByRoom.value = { ...prefsByRoom.value, [roomId]: res.data }
    } else if (prev) {
      prefsByRoom.value = { ...prefsByRoom.value, [roomId]: prev }
    }
    return res
  }

  const loadDirectory = async () => {
    const pid = activePilgrimageId.value
    if (!pid || (typeof navigator !== 'undefined' && !navigator.onLine)) return
    loadingDirectory.value = true
    try {
      const res = await getRepos().directory.list(pid)
      if (res.ok) {
        directory.value = res.data.items
        pilgrimagePhone.value = res.data.pilgrimagePhone || ''
        groupPhones.value = res.data.groupPhones || {}
      }
    } finally {
      loadingDirectory.value = false
    }
  }

  const openDirectRoom = async (recipientUserId: string): Promise<ChatRoom | null> => {
    const pid = activePilgrimageId.value
    if (!pid) return null
    const res = await getRepos().directory.openDirect(pid, recipientUserId)
    if (!res.ok) return null
    const exists = rooms.value.some((r) => r.id === res.data.id)
    if (!exists) {
      rooms.value = [res.data, ...rooms.value]
    }
    return res.data
  }

  const shareHistory = async (roomId: string, recipientName?: string) => {
    const res = await getRepos().directory.shareHistory(roomId, recipientName ? { recipientName } : {})
    if (res.ok) {
      await loadMessages(roomId)
    }
    return res
  }

  const loadAttendance = async (roomId: string) => {
    if (!roomId || (typeof navigator !== 'undefined' && !navigator.onLine)) return
    const res = await getRepos().attendance.list(roomId)
    if (!res.ok) return
    const next = { ...attendanceChecks.value }
    for (const check of res.data) next[check.id] = check
    attendanceChecks.value = next
  }

  const createAttendance = async (payload: {
    room: string
    title: string
    deadline: string
    userIds: string[]
  }) => {
    const res = await getRepos().attendance.create(payload)
    if (res.ok) {
      attendanceChecks.value = { ...attendanceChecks.value, [res.data.id]: res.data }
      await loadMessages(payload.room)
    }
    return res
  }

  const confirmAttendance = async (checkId: string, code: string) => {
    const res = await getRepos().attendance.confirm(checkId, code)
    if (res.ok) {
      const prev = attendanceChecks.value[checkId]
      if (prev) {
        attendanceChecks.value = {
          ...attendanceChecks.value,
          [checkId]: {
            ...prev,
            entries: prev.entries.map((entry) =>
              entry.id === res.data.id ? { ...entry, ...res.data } : entry,
            ),
          },
        }
      }
    }
    return res
  }

  const mutedRoomIds = computed(() => {
    const out: Record<string, boolean> = {}
    for (const [roomId, pref] of Object.entries(prefsByRoom.value)) {
      if (pref?.muted) out[roomId] = true
    }
    return out
  })

  const unreadCounts = computed(() => {
    const out: Record<string, number> = {}
    for (const r of rooms.value) {
      const seen = unread.value[r.id] || ''
      const msgs = messagesByRoom.value[r.id] || []
      const count = msgs.filter(
        (m) => m.author !== session.userId && (!seen || (m.created || '') > seen),
      ).length
      if (count > 0) out[r.id] = count
    }
    return out
  })

  const mentionsByRoom = computed(() => {
    const out: Record<string, number> = {}
    for (const r of rooms.value) {
      const seen = unread.value[r.id] || ''
      const msgs = messagesByRoom.value[r.id] || []
      const count = msgs.filter(
        (m) =>
          m.author !== session.userId &&
          (!seen || (m.created || '') > seen) &&
          messageMentionsUser(m, session.userId || undefined),
      ).length
      if (count > 0) out[r.id] = count
    }
    return out
  })

  const totalUnreadMentions = computed(() =>
    Object.values(mentionsByRoom.value).reduce((sum, n) => sum + n, 0),
  )

  /**
   * Liczba nieprzeczytanych wiadomości w czacie (suma po pokojach).
   * Znak przy ikonie czatu na dolnym pasku; 0 = brak plomby.
   */
  const totalUnread = computed(() => Object.values(unreadCounts.value).reduce((sum, n) => sum + n, 0))
  // Dolna nawigacja czyta lekki licznik bez importu całego store'a (P-09).
  watch(
    totalUnread,
    (value) => {
      chatUnreadTotal.value = value
    },
    { immediate: true },
  )

  const lastBodies = computed(() => {
    const out: Record<string, string> = {}
    for (const r of rooms.value) {
      const list = messagesByRoom.value[r.id] || []
      const last = list[list.length - 1]
      if (last?.body) out[r.id] = last.body
    }
    return out
  })

  const officialPhoneForRoom = (room?: ChatRoom | null): string => {
    if (!room) return pilgrimagePhone.value
    if (room.roomType === 'group' && room.group) {
      return groupPhones.value[room.group] || pilgrimagePhone.value
    }
    if (room.roomType === 'direct') {
      const otherId = room.dmParticipants.find((id) => id !== session.userId)
      if (!otherId) return ''
      return directory.value.find((e) => e.userId === otherId)?.contactPhone || ''
    }
    return pilgrimagePhone.value
  }

  const clearCache = async () => {
    await clearAllChatCache()
  }

  const resetState = () => {
    stopRealtime()
    e2eeEngine = null
    e2ee.reset()
    rooms.value = []
    messagesByRoom.value = {}
    hydration.clear()
    outgoing.clear()
    reactionsByMessage.value = {}
    polls.value = {}
    votesByPoll.value = {}
    pinsByRoom.value = {}
    mentionGroupsByRoom.value = {}
    prefsByRoom.value = {}
    directory.value = []
    attendanceChecks.value = {}
    pilgrimagePhone.value = ''
    groupPhones.value = {}
    unread.value = {}
    loadingDirectory.value = false
    loadingRooms.value = false
    loadingMessages.value = {}
    olderExhaustedByRoom.value = {}
    error.value = null
    try {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('ordynariat:chat:read:')) localStorage.removeItem(key)
      }
    } catch {
      /* brak localStorage */
    }
  }

  return {
    rooms,
    messagesByRoom,
    reactionsByMessage,
    polls,
    votesByPoll,
    pinsByRoom,
    prefsByRoom,
    mutedRoomIds,
    directory,
    attendanceChecks,
    pilgrimagePhone,
    groupPhones,
    loadingDirectory,
    loadingRooms,
    loadingMessages,
    error,
    unread,
    unreadCounts,
    mentionsByRoom,
    totalUnreadMentions,
    totalUnread,
    lastBodies,
    realtimeConnected,
    activePilgrimageId,
    sortedRooms,
    loadRooms,
    loadMessages,
    loadOlderMessages,
    olderExhaustedByRoom,
    sendText,
    retryText,
    sendFiles,
    loadReactions,
    toggleReaction,
    loadPoll,
    votePoll,
    createPoll,
    loadPins,
    createPin,
    updatePin,
    deletePin,
    mentionGroupsByRoom,
    loadMentionGroups,
    createMentionGroup,
    deleteMentionGroup,
    deleteMessage,
    loadRoomPrefs,
    toggleMute,
    updateRoomPref,
    loadDirectory,
    openDirectRoom,
    shareHistory,
    loadAttendance,
    createAttendance,
    confirmAttendance,
    officialPhoneForRoom,
    ensureRealtime,
    stopRealtime,
    markRead,
    clearCache,
    resetState,
    e2eeIdentity: e2ee.identity,
    e2eeStoragePersisted: e2ee.storagePersisted,
    e2eeRecoveryCode: e2ee.recoveryCode,
    e2eeRecoveryRequest: e2ee.recoveryRequest,
    e2eeRoomState: e2ee.roomState,
    e2eeBusy: e2ee.busy,
    e2eeError: e2ee.error,
    ensureE2eeRoom: e2ee.ensureRoom,
    recoverE2ee: e2ee.recover,
    resetE2eeIdentity: e2ee.resetIdentity,
    requestE2eeRecovery: e2ee.requestRecovery,
    requestE2eeReset: e2ee.requestReset,
    closeE2eeRecoveryDialog: e2ee.closeRecoveryDialog,
    ackE2eeRecoveryCode: e2ee.ackRecoveryCode,
    e2eeAutoProtectedNotice: e2ee.autoProtectedNotice,
    dismissE2eeAutoProtectedNotice: e2ee.dismissAutoProtectedNotice,
    e2eeBackupStatus: e2ee.backupStatus,
    refreshE2eeBackupStatus: e2ee.refreshBackupStatus,
    disableE2eeAutoRecovery: e2ee.disableAutoRecovery,
    loadE2eeEmergencyCode: e2ee.loadEmergencyCode,
    startE2eeQrUnlock,
    pollE2eeQrUnlock,
    completeE2eeQrUnlock,
    approveE2eeQrPairing,
  }
})
