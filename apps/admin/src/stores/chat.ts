import {
  ChatE2ee,
  newIdempotencyKey,
  RealtimeClient,
  createChatKeyTransport,
  createChatRepositories,
  createIndexedDbKeyStore,
  createQrPairingTransport,
  decryptMessages,
  sealAttachments,
} from '@ordynariat/api-client'
import { useChatE2ee } from '@ordynariat/ui/composables/useChatE2ee'
import { Notify } from 'quasar'
import {
  buildPinExpiresAt,
  generateIdentity,
  mergeCaughtUp,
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
  type Result,
} from '@ordynariat/shared'
import { messageMentionsUser } from '@ordynariat/ui/utils/chat'
import { makeChatThumbnail } from '@ordynariat/ui/utils/image'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { router } from '@/router'
import { useAdminContextStore } from './adminContext'
import { adminClient, useAdminSessionStore } from './adminSession'

/**
 * ADR-0117: jedyne odmowy czatu, których konkretny tekst serwera warto pokazać.
 * Poza nimi zostaje ogólny komunikat statusu HTTP.
 */
const CHAT_OFF_MESSAGES = [
  'Czat jest wyłączony w tej pielgrzymce.',
  'Ta funkcja jest wyłączona dla Twojej grupy.',
]

/** ADR-0117: „Brak uprawnień do tej operacji.” nie mówi, że wyłączono czat. */
const explainChatOff = <T>(res: Result<T>): Result<T> =>
  !res.ok && res.error.serverMessage && CHAT_OFF_MESSAGES.includes(res.error.serverMessage)
    ? { ok: false, error: { ...res.error, message: res.error.serverMessage } }
    : res

/**
 * #770: stan wczytań pokoju w jednej numeracji - numer ostatniego żądania, numer zastosowanej
 * odpowiedzi i liczba otwartych wczytań. Dociąg bierze numer z tej samej sekwencji co strona.
 */
interface MessagesLoad {
  requested: number
  applied: number
  open: number
}

export const useAdminChatStore = defineStore('adminChat', () => {
  const session = useAdminSessionStore()
  const context = useAdminContextStore()

  const rooms = ref<ChatRoom[]>([])
  const messagesByRoom = ref<Record<string, ChatMessage[]>>({})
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
  const unread = ref<Record<string, string>>({})
  const loadingRooms = ref(false)
  const loadingMessages = ref<Record<string, boolean>>({})
  const loadingDirectory = ref(false)
  const realtimeConnected = ref(typeof navigator !== 'undefined' ? navigator.onLine : true)
  const error = ref<string | null>(null)

  let loadedForPilgrimageId = ''
  let realtime: RealtimeClient | null = null
  let repos: ReturnType<typeof createChatRepositories> | null = null
  /** Rośnie przy stopRealtime: odpowiedź dociągu sprzed zatrzymania (wylogowanie, wyjście z czatu) jest nieaktualna. */
  let realtimeEpoch = 0
  /**
   * #715: czy ten klient realtime był już połączony. Pierwsze `online` nie liczy kotwicy -
   * lista sprzed połączenia nie dowodzi przerwy; reset przy tworzeniu klienta (także po 403).
   */
  let realtimeEverConnected = false
  /** #715: dociąg po ponownym połączeniu - co najwyżej jeden trwający i jeden oczekujący. */
  let catchUpRun: Promise<void> | null = null
  let catchUpPending = false

  /** ADR-0117: czat wyłączony dla aktywnej pielgrzymki (to samo źródło co widok). */
  const chatDisabled = (): boolean => Boolean(context.active?.chatDisabled)

  const getRepos = () => {
    if (!repos) repos = createChatRepositories(adminClient)
    return repos
  }

  // ADR-0060: admin jest członkiem pokoju z własnym kluczem — moderuje przez członkostwo, nie przez serwer.
  let e2eeEngine: ChatE2ee | null = null
  const getE2ee = (): ChatE2ee | null => {
    const userId = session.userId
    if (!userId) return null
    e2eeEngine ??= new ChatE2ee({
      userId,
      transport: createChatKeyTransport(adminClient, userId),
      store: createIndexedDbKeyStore(),
    })
    return e2eeEngine
  }
  // Trwały magazyn chroni klucze E2E przed wyczyszczeniem; brak zgody nie blokuje czatu.
  const requestStoragePersistence = async (): Promise<boolean> => {
    try {
      const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
      if (!storage?.persist) return false
      if (await storage.persisted()) return true
      return await storage.persist()
    } catch {
      return false
    }
  }
  const e2ee = useChatE2ee(getE2ee, {
    onRoomReady: (roomId) => void loadMessages(roomId),
    requestStoragePersistence,
    getOwner: () => session.userId,
  })
  const decryptForRoom = async <T extends ChatMessage>(roomId: string, messages: T[]): Promise<T[]> => {
    const plain = await decryptMessages(getE2ee(), roomId, messages)
    e2ee.noteDecrypted(roomId, plain)
    return plain
  }
  const e2eeLocked = {
    ok: false as const,
    error: {
      kind: 'validation' as const,
      message: 'Czat jest odblokowywany. Poczekaj chwilę i spróbuj ponownie.',
      retryable: true,
    },
  }

  // #724: klucz efemeryczny bieżącej sesji parowania QR (komputer) - tylko w pamięci.
  let pendingQrKey: CryptoKey | null = null

  const startE2eeQrUnlock = async () => {
    const eph = await generateIdentity()
    pendingQrKey = eph.privateKey
    const res = await createQrPairingTransport(adminClient).createPairing(eph.publicKey)
    return {
      pairingId: res.id,
      verifyCode: res.verifyCode,
      ephemeralPub: eph.publicKey,
      expiresAt: res.expiresAt,
    }
  }

  const pollE2eeQrUnlock = async (pairingId: string) => {
    const res = await createQrPairingTransport(adminClient).consumePairing(pairingId)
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
    await createQrPairingTransport(adminClient).approvePairing({
      pairingId: input.pairingId,
      verifyCode: input.verifyCode,
      wrappedPayload,
    })
  }

  /** Treść nieudanych wiadomości, klucz `osoba:pokój`. Zmiana pielgrzymki jej nie kasuje (#810). */
  const unsentByRoom = ref<Record<string, string>>({})

  const resetState = () => {
    e2eeEngine = null
    e2ee.reset()
    rooms.value = []
    messagesByRoom.value = {}
    reactionsByMessage.value = {}
    polls.value = {}
    votesByPoll.value = {}
    pinsByRoom.value = {}
    mentionGroupsByRoom.value = {}
    prefsByRoom.value = {}
    directory.value = []
    pilgrimagePhone.value = ''
    groupPhones.value = {}
    unread.value = {}
  }

  const sortedRooms = computed(() =>
    [...rooms.value].sort((a, b) => (b.lastMessageAt || '').localeCompare(a.lastMessageAt || '')),
  )

  /** Numer żądania listy pokoi: spóźniona odpowiedź nie zdejmuje wskaźnika nowszego żądania. */
  let roomsRequestId = 0

  const loadRooms = async () => {
    const pid = context.activeId
    if (loadedForPilgrimageId && loadedForPilgrimageId !== pid) {
      resetState()
    }
    loadedForPilgrimageId = pid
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
      if (epoch !== realtimeEpoch || pid !== context.activeId) return
      if (res.ok) rooms.value = res.data
      else error.value = res.error.message
    } finally {
      if (requestId === roomsRequestId) loadingRooms.value = false
    }
  }

  /** #770: stan wczytań pokoju - spóźniona odpowiedź starszego nie nadpisze nowszej. */
  const messagesLoadByRoom = new Map<string, MessagesLoad>()
  const messagesLoad = (roomId: string): MessagesLoad => {
    const load = messagesLoadByRoom.get(roomId) ?? { requested: 0, applied: 0, open: 0 }
    messagesLoadByRoom.set(roomId, load)
    return load
  }

  const loadMessages = async (roomId: string) => {
    if (!roomId) return
    loadingMessages.value[roomId] = true
    const epoch = realtimeEpoch
    const pid = context.activeId
    const load = messagesLoad(roomId)
    load.open += 1
    let changes: Set<string> | null = null
    try {
      await e2ee.ensureRoom(roomId)
      // #770: numer żądania bierze się przy wysłaniu strony, nie przed czekaniem na tożsamość -
      // dociąg wykonany w międzyczasie unieważniłby tę, potrzebną stronę.
      // Śledzenie zmian też startuje tutaj: strona zawiera zmiany sprzed żądania.
      changes = beginRealtimeChanges(roomId)
      const requestId = ++load.requested
      const changed = changes
      const res = await getRepos().messages.list(roomId, { perPage: 30 })
      if (res.ok) {
        const incoming = await decryptForRoom(roomId, [...res.data.items].reverse())
        // Po wylogowaniu, zatrzymaniu realtime albo zmianie pielgrzymki strona jest nieaktualna.
        if (epoch !== realtimeEpoch || pid !== context.activeId) return
        // Spóźniona odpowiedź starszego żądania nie nadpisze listy, którą nowsze już zastosowało.
        if (load.applied > requestId) return
        load.applied = requestId
        // Lista mogła się zmienić w trakcie odszyfrowania - czytamy ją dopiero teraz.
        const existing = messagesByRoom.value[roomId] || []
        const pageOldest = incoming.length ? createdTime(incoming[0]?.created) : undefined
        const morePages = res.data.totalPages > 1
        // Ta sama reguła co dociąg: bez potwierdzenia na stronie zostają tylko zmiany realtime
        // mieszczące się w pobranej stronie; wiersz usunięty na serwerze znika.
        const merged = mergeCaughtUp({
          current: existing,
          fetched: incoming,
          isLocalCopy,
          changedDuringCatchUp: changed,
          keepCurrent: (m) =>
            changed.has(m.id) && (!morePages || withinFetchedPage(createdTime(m.created), pageOldest)),
        })
        messagesByRoom.value = { ...messagesByRoom.value, [roomId]: merged }
        // #715: świeża najnowsza strona unieważnia kotwicę dociągu; offline liczymy ją od nowa.
        forgetCatchUpAnchor(roomId)
        if (!realtimeConnected.value) rememberCatchUpAnchor(roomId)
      }
    } finally {
      if (changes) endRealtimeChanges(roomId, changes)
      // Wskaźnik zdejmuje dopiero ostatnie otwarte wczytanie pokoju.
      load.open -= 1
      if (!load.open) loadingMessages.value[roomId] = false
    }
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

  /** Panel nie trzyma kopii optymistycznych w liście pokoju - każdy wiersz jest z serwera. */
  const isLocalCopy = (_m: ChatMessage): boolean => false

  /** #715: czas wiadomości jako liczba - `created` bywa ISO (T) albo tekstem PocketBase (spacja). */
  const createdTime = (value?: string): number => {
    const time = Date.parse(String(value ?? ''))
    return Number.isNaN(time) ? 0 : time
  }

  /**
   * #770: czy wiersz mieści się w pobranej stronie? Wiersz starszy od niej zostawiłby dziurę,
   * której nie da się już dociągnąć (starsze strony idą tylko wstecz od najstarszego wiersza).
   */
  const withinFetchedPage = (created: number, pageOldest?: number): boolean =>
    pageOldest === undefined || created >= pageOldest

  /** Pokój otwarty teraz (trasa `admin-chat-room`); poza pokojem pusty identyfikator. */
  const openRoomId = (): string => {
    const route = router.currentRoute.value
    return route.name === 'admin-chat-room' ? String(route.params.roomId || '') : ''
  }

  /**
   * #715: kotwica dociągu na pokój - najnowsza znana wiadomość serwera z chwili utraty połączenia.
   * Trzymana, dopóki dociąg połączy listę (albo ją zastąpi); `has` odróżnia brak kotwicy od pustej listy.
   */
  const catchUpAnchors = new Map<string, string | undefined>()
  /**
   * #715, #770: zmiany realtime w trakcie żądań - każdy otwarty przebieg ma własny zbiór.
   * Wspólny zbiór gubił zmiany, gdy jedno z żądań kończyło się wcześniej.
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
  const loadCatchUpReactions = async (messages: ChatMessage[], stale: () => boolean): Promise<void> => {
    // Znane reakcje też odświeżamy: w przerwie mogły dojść zdarzenia, których nie widzieliśmy.
    // `catchUpReactions` chroni przed powtarzaniem w tej samej sesji realtime.
    const ids = messages.map((m) => m.id).filter((id) => !catchUpReactions.has(id))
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
    // #770: dociąg bierze numer z tej samej sekwencji co wczytania pokoju - wczytanie
    // rozpoczęte przed nim nie cofnie dociągniętych wierszy.
    const load = messagesLoad(roomId)
    const requestId = ++load.requested
    const pid = context.activeId
    const stale = (): boolean =>
      epoch !== realtimeEpoch || pid !== context.activeId || openRoomId() !== roomId || chatDisabled()
    const pagesNewestFirst: ChatMessage[][] = []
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
    // Pomijamy wtedy tylko zapisy listy i kotwicy; klucze, obecność, ankiety, piny i reakcje
    // odświeżamy dalej.
    const superseded = load.applied > requestId
    if (!superseded) load.applied = requestId
    const current = messagesByRoom.value[roomId] || []
    const newestPage = pagesNewestFirst[0]!
    // Połączenie albo cała historia: dociągnięta historia. Zastąpienie: najnowsza strona,
    // wiadomości zmienione przez realtime i te nowsze od pobranej strony (live w trakcie dociągu).
    const fetched = bridged || reachedEnd ? pagesNewestFirst.slice().reverse().flat() : newestPage
    const newestFetched = newestPage[newestPage.length - 1]
    const oldestFetched = newestPage[0]
    // Strona obejmuje [najstarszy, najnowszy]; wiersz starszy od niej zostawiłby dziurę,
    // której nie da się już dociągnąć (starsze strony idą tylko wstecz od najstarszego).
    const pageOldest = createdTime(oldestFetched?.created)
    const pageNewest = createdTime(newestFetched?.created)
    const keepAfterReplace = (m: ChatMessage): boolean => {
      if (!oldestFetched) return changed.has(m.id)
      const created = createdTime(m.created)
      return created >= pageOldest && (changed.has(m.id) || created >= pageNewest)
    }
    const merged = mergeCaughtUp({
      current: bridged ? current : current.filter(keepAfterReplace),
      fetched,
      isLocalCopy,
      changedDuringCatchUp: changed,
    })
    // Bez zmian merge zwraca tę samą tablicę - wtedy nie podmieniamy stanu.
    if (!superseded && merged !== current) {
      messagesByRoom.value = { ...messagesByRoom.value, [roomId]: merged }
    }
    if (!superseded) forgetCatchUpAnchor(roomId)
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
   * #715: po ponownym połączeniu z udaną subskrypcją (realtime woła to tylko przy drugim i kolejnym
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

  const ensureRoom = async (roomId: string): Promise<ChatRoom | null> => {
    const existing = rooms.value.find((r) => r.id === roomId)
    if (existing) return existing
    if (!rooms.value.length && context.activeId) {
      await loadRooms()
      const afterLoad = rooms.value.find((r) => r.id === roomId)
      if (afterLoad) return afterLoad
    }
    const roomsRepo = getRepos().rooms as {
      get?: (id: string) => Promise<{ ok: boolean; data?: ChatRoom }>
    }
    if (typeof roomsRepo.get === 'function') {
      const res = await roomsRepo.get(roomId)
      if (res.ok && res.data) {
        if (!rooms.value.some((r) => r.id === res.data!.id)) {
          rooms.value = [...rooms.value, res.data]
        }
        return res.data
      }
    }
    return null
  }

  /**
   * #809: wiadomość bez odpowiedzi serwera. Mogła zostać zapisana, więc ta sama treść wysłana
   * jeszcze raz idzie z tym samym kluczem i nie powstaje druga.
   */
  let unconfirmedText: {
    content: string
    cipher: Awaited<ReturnType<ChatE2ee['encrypt']>>
    idempotencyKey: string
  } | null = null

  /** Jedno ponowienie z tym samym kluczem: wolna odpowiedź to jeszcze nie błąd wysłania. */
  const retryOnce = async <R extends { ok: true } | { ok: false; error: { retryable: boolean } }>(
    send: () => Promise<R>,
  ): Promise<R> => {
    const first = await send()
    return first.ok || !first.error.retryable ? first : send()
  }

  const sendText = async (roomId: string, body: string, opts?: { replyTo?: string; mentions?: string[] }) => {
    const room = await ensureRoom(roomId)
    if (!room) {
      return {
        ok: false as const,
        error: { kind: 'not_found' as const, message: 'Nie znaleziono pokoju czatu.', retryable: false },
      }
    }
    await e2ee.ensureRoom(roomId)
    const content = JSON.stringify([session.userId, roomId, body, opts?.replyTo ?? '', opts?.mentions ?? []])
    let attempt = unconfirmedText?.content === content ? unconfirmedText : null
    if (!attempt) {
      try {
        const engine = getE2ee()
        if (!engine) return e2eeLocked
        attempt = {
          content,
          cipher: await engine.encrypt(roomId, body),
          idempotencyKey: newIdempotencyKey(),
        }
      } catch {
        return e2eeLocked
      }
    }
    const { cipher, idempotencyKey } = attempt
    const res = await retryOnce(() =>
      getRepos().messages.sendText({
        room: roomId,
        cipher,
        pilgrimage: room.pilgrimage,
        group: room.group,
        replyTo: opts?.replyTo,
        mentions: opts?.mentions,
        idempotencyKey,
      }),
    )
    unconfirmedText = !res.ok && res.error.retryable ? attempt : null
    if (res.ok) {
      // #770: odpowiedź POST to zmiana w trakcie żądania - pobrana strona nie może jej cofnąć.
      noteRealtimeChange(roomId, res.data.id)
      const list = messagesByRoom.value[roomId] || []
      if (!list.some((m) => m.id === res.data.id)) {
        messagesByRoom.value = { ...messagesByRoom.value, [roomId]: [...list, { ...res.data, body }] }
      }
      room.lastMessageAt = res.data.created || new Date().toISOString()
    }
    return explainChatOff(res)
  }

  const sendFiles = async (
    roomId: string,
    files: File[],
    _type: 'image' | 'video' | 'audio' | 'file',
    body = '',
    opts?: { replyTo?: string; mentions?: string[] },
  ) => {
    const room = await ensureRoom(roomId)
    if (!room) {
      return {
        ok: false as const,
        error: { kind: 'not_found' as const, message: 'Nie znaleziono pokoju czatu.', retryable: false },
      }
    }
    // ADR-0062: pliki i podpis szyfrowane na urządzeniu; serwer dostaje tylko `file<i>.bin`,
    // a nazwy, typy i klucze plików są w kopercie szyfrogramu (rodzaj pliku też: `type` z koperty).
    await e2ee.ensureRoom(roomId)
    let cipher: Awaited<ReturnType<ChatE2ee['encrypt']>>
    let sealed: Awaited<ReturnType<typeof sealAttachments>>
    try {
      const engine = getE2ee()
      if (!engine) return e2eeLocked
      sealed = await sealAttachments(files, makeChatThumbnail)
      cipher = await engine.encrypt(roomId, body, sealed.files)
    } catch {
      return e2eeLocked
    }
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
    if (res.ok) {
      // #770: odpowiedź POST to zmiana w trakcie żądania - pobrana strona nie może jej cofnąć.
      noteRealtimeChange(roomId, res.data.id)
      const list = messagesByRoom.value[roomId] || []
      if (!list.some((m) => m.id === res.data.id)) {
        messagesByRoom.value = {
          ...messagesByRoom.value,
          [roomId]: [...list, { ...res.data, body, encryptedFiles: sealed.files }],
        }
      }
      room.lastMessageAt = res.data.created || new Date().toISOString()
    }
    return explainChatOff(res)
  }

  const loadReactions = async (messageId: string) => {
    const res = await getRepos().reactions.listByMessage(messageId)
    if (res.ok) {
      reactionsByMessage.value = { ...reactionsByMessage.value, [messageId]: res.data }
    }
  }

  const toggleReaction = async (messageId: string, emoji: string) => {
    const uid = session.userId || ''
    if (!uid) return
    const res = await getRepos().reactions.toggle(messageId, emoji, uid)
    if (res.ok) {
      await loadReactions(messageId)
    }
  }

  const loadPoll = async (pollId: string) => {
    const [pRes, vRes] = await Promise.all([getRepos().polls.get(pollId), getRepos().polls.votes(pollId)])
    if (pRes.ok) polls.value = { ...polls.value, [pollId]: pRes.data }
    if (vRes.ok) votesByPoll.value = { ...votesByPoll.value, [pollId]: vRes.data }
  }

  const votePoll = async (pollId: string, optionId: string) => {
    const uid = session.userId || ''
    if (!uid) return
    const existing = (votesByPoll.value[pollId] || []).find((v) => v.user === uid && v.optionId === optionId)
    const res = existing
      ? await getRepos().polls.unvote(pollId, optionId, uid)
      : await getRepos().polls.vote(pollId, optionId, uid)
    if (res.ok) await loadPoll(pollId)
    return res
  }

  const createPoll = async (roomId: string, question: string, options: string[], multi = false) => {
    const room = rooms.value.find((r) => r.id === roomId)
    if (!room) return
    const opts = options.map((label, i) => ({ id: `o${i + 1}`, label }))
    // Jeden klucz dla ankiety i jej wiadomości: ponowienie nie tworzy drugiej pary (#809).
    const idempotencyKey = newIdempotencyKey()
    const pollRes = await retryOnce(() =>
      getRepos().polls.create({ room: roomId, question, options: opts, multi, idempotencyKey }),
    )
    if (!pollRes.ok) return explainChatOff(pollRes)
    const msgRes = await retryOnce(() =>
      getRepos().messages.sendPollMessage({
        room: roomId,
        body: question,
        pollId: pollRes.data.id,
        pilgrimage: room.pilgrimage,
        group: room.group || '',
        idempotencyKey,
      }),
    )
    if (msgRes.ok) {
      // #770: odpowiedź POST to zmiana w trakcie żądania - pobrana strona nie może jej cofnąć.
      noteRealtimeChange(roomId, msgRes.data.id)
      // Realtime mógł już dodać tę wiadomość (SSE szybsze niż odpowiedź POST).
      const list = (messagesByRoom.value[roomId] || []).filter((m) => m.id !== msgRes.data.id)
      messagesByRoom.value = { ...messagesByRoom.value, [roomId]: [...list, msgRes.data] }
    }
    return explainChatOff(msgRes)
  }

  const loadPins = async (roomId: string) => {
    if (!roomId) return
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

  /** ADR-0063: usunięcie wiadomości = nagrobek; lokalnie od razu, realtime rozsyła to samo innym. */
  const deleteMessage = async (messageId: string) => {
    const res = await getRepos().messages.remove(messageId)
    if (!res.ok) return res
    for (const [roomId, list] of Object.entries(messagesByRoom.value)) {
      const i = list.findIndex((m) => m.id === messageId)
      if (i < 0) continue
      // #770: strona pobrana przed usunięciem nie może przywrócić treści.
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
    }
    return res
  }

  const loadRoomPrefs = async () => {
    const uid = session.userId
    if (!uid) return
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
    const res = await getRepos().prefs.setMuted(roomId, uid, muted)
    if (res.ok) {
      prefsByRoom.value = { ...prefsByRoom.value, [roomId]: res.data }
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
    const pid = context.activeId
    if (!pid) return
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
    const pid = context.activeId
    if (!pid) return null
    const res = await getRepos().directory.openDirect(pid, recipientUserId)
    if (!res.ok) return null
    if (!rooms.value.some((r) => r.id === res.data.id)) {
      rooms.value = [res.data, ...rooms.value]
    }
    return res.data
  }

  /** Czat grupy: zaklada pokoj (jesli nie istnieje) i zwraca go. */
  const openGroupRoom = async (groupId: string): Promise<ChatRoom | null> => {
    if (!groupId) return null
    const res = await getRepos().directory.openGroupRoom(groupId)
    if (!res.ok) return null
    if (!rooms.value.some((r) => r.id === res.data.id)) {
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

  /** Nowa podgrupa pielgrzymki (ADR-0053) - admin lub opiekun. */
  const createGroup = async (pilgrimageId: string, name: string) => {
    const res = await getRepos().groups.create(pilgrimageId, name)
    return res
  }

  /** Dopisanie osób z pielgrzymki do grupy pokoju (ADR-0053). */
  const addGroupMembers = async (roomId: string, userIds: string[]) => {
    const res = await getRepos().members.add(roomId, userIds)
    if (res.ok) {
      await loadRooms()
      await loadMessages(roomId)
      // Katalog niesie `groupId` — bez odświeżenia dodana osoba nadal widnieje
      // jako kandydat przy następnym otwarciu dialogu.
      await loadDirectory()
      await loadAttendance(roomId)
    }
    return res
  }

  const loadAttendance = async (roomId: string) => {
    if (!roomId) return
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
    return explainChatOff(res)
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

  const markRead = (roomId: string) => {
    const list = messagesByRoom.value[roomId] || []
    const last = list[list.length - 1]
    if (last?.created) {
      unread.value = { ...unread.value, [roomId]: last.created }
    }
  }

  const ensureRealtime = () => {
    // Bez sesji połączenie nic nie dostanie, a zajęłoby miejsce połączeniu po zalogowaniu.
    if (realtime || chatDisabled() || !session.userId) return
    realtimeEverConnected = false
    realtime = new RealtimeClient({
      baseUrl: adminClient.url,
      getToken: () => adminClient.authToken,
      onUnauthorized: (status: number) => {
        // 403 to odmowa subskrypcji (np. wyłączony czat), a nie nieważna sesja.
        if (status === 403) realtime = null
        else session.logout()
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
      const decoded = toChatMessage(ev.record)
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
        const cur = messagesByRoom.value[roomId] || []
        messagesByRoom.value = {
          ...messagesByRoom.value,
          [roomId]: cur.filter((m) => m.id !== id),
        }
        return
      }
      if (!decoded.ok || !decoded.data.room) return
      const msg = (await decryptForRoom(decoded.data.room, [decoded.data]))[0]!
      // #715: zmiana live w trakcie dociągu - pobrana strona nie nadpisze tej wiadomości.
      noteRealtimeChange(msg.room, msg.id)
      if (msg.ciphertext && !msg.body) void e2ee.ensureRoom(msg.room)
      const cur = messagesByRoom.value[msg.room] || []
      const idx = cur.findIndex((m) => m.id === msg.id)
      const next = idx >= 0 ? cur.map((m, i) => (i === idx ? msg : m)) : [...cur, msg]
      messagesByRoom.value = { ...messagesByRoom.value, [msg.room]: next }
      const room = rooms.value.find((r) => r.id === msg.room)
      if (room) room.lastMessageAt = msg.created || room.lastMessageAt
      if (msg.type === 'poll' && msg.poll) void loadPoll(msg.poll)
      if (msg.systemKind === 'attendance') {
        void loadAttendance(msg.room)
        if (ev.action === 'create' && msg.author !== session.userId) {
          const title = String(msg.systemMeta?.title || msg.body || 'Sprawdź obecność')
          Notify.create({ type: 'info', message: `Rozpoczęto sprawdzanie obecności: ${title}` })
        }
      }
    })
    realtime.subscribe('chat_rooms', () => {
      void loadRooms()
    })
    // Zmiana wpisu obecnosci (potwierdzenie skanem) ma byc widoczna u sztabu
    // od razu. Subskrybujemy TYLKO wpisy - rekord sprawdzenia zawiera token QR,
    // a czytac go moga wszyscy uczestnicy pielgrzymki.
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
    realtime.subscribe('chat_room_prefs', () => {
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
    // Otwarte zbiory zmian zwalniają żądania w `finally`.
    catchUpAnchors.clear()
    catchUpReactions.clear()
    realtimeConnected.value = false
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

  return {
    rooms,
    unsentByRoom,
    sortedRooms,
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
    unread,
    unreadCounts,
    mentionsByRoom,
    totalUnreadMentions,
    lastBodies,
    loadingRooms,
    loadingMessages,
    loadingDirectory,
    realtimeConnected,
    error,
    loadRooms,
    loadMessages,
    sendText,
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
    openGroupRoom,
    shareHistory,
    createGroup,
    addGroupMembers,
    loadAttendance,
    createAttendance,
    confirmAttendance,
    officialPhoneForRoom,
    markRead,
    ensureRealtime,
    stopRealtime,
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
