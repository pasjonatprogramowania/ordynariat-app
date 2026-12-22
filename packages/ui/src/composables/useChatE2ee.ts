/**
 * Stan czatu E2E dla magazynów web i admin (ADR-0060): tożsamość, kod odzyskiwania,
 * gotowość pokoi. Silnik kryptograficzny (`ChatE2ee` z api-client) jest wstrzykiwany,
 * dzięki czemu ten moduł nie zależy od sieci ani IndexedDB.
 */
import { ref } from 'vue'

export type E2eeIdentityState = 'ready' | 'needs_setup' | 'needs_recovery' | 'unavailable'
export type E2eeRoomState = 'ready' | 'waiting' | 'offline_no_key' | 'no_access'
/** Żądanie użytkownika otwarcia dialogu: wpisanie kodu albo potwierdzenie resetu. */
export type E2eeRecoveryRequest = 'recover' | 'reset' | null

export interface E2eeEngine {
  init(): Promise<E2eeIdentityState>
  setup(): Promise<{ recoveryCode: string }>
  recover(code: string): Promise<void>
  resetIdentity(): Promise<{ recoveryCode: string }>
  prepareRoom(room: string): Promise<{ state: E2eeRoomState; version: number }>
}

const RETRY_MS = 10_000
const MAX_RETRIES = 30

export const useChatE2ee = (
  getEngine: () => E2eeEngine | null,
  opts: {
    onRoomReady?: (room: string) => void
    requestStoragePersistence?: () => Promise<boolean>
  } = {},
) => {
  const identity = ref<E2eeIdentityState | 'unknown'>('unknown')
  const recoveryCode = ref<string | null>(null)
  const recoveryRequest = ref<E2eeRecoveryRequest>(null)
  const roomState = ref<Record<string, E2eeRoomState>>({})
  const busy = ref(false)
  const error = ref('')
  /** Trwały magazyn przeglądarki dla kluczy E2E: null = jeszcze nie pytano. */
  const storagePersisted = ref<boolean | null>(null)
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  let initPromise: Promise<void> | null = null

  // Prośba o trwały magazyn nigdy nie blokuje ani nie psuje czatu: klucze działają
  // też bez niej, tylko system może je wyczyścić przy braku miejsca.
  const ensureStoragePersistence = async (): Promise<void> => {
    const request = opts.requestStoragePersistence
    if (!request) return
    try {
      storagePersisted.value = await request()
    } catch {
      storagePersisted.value = false
    }
  }

  const ensureIdentity = async (engine: E2eeEngine): Promise<void> => {
    if (identity.value === 'ready') return
    initPromise ??= (async () => {
      identity.value = await engine.init()
      if (identity.value === 'ready' && storagePersisted.value === null) {
        void ensureStoragePersistence()
      }
      if (identity.value === 'needs_setup') {
        // Pierwsze użycie: klucze powstają automatycznie, a kod odzyskiwania pokazujemy raz.
        const res = await engine.setup()
        recoveryCode.value = res.recoveryCode
        identity.value = 'ready'
        void ensureStoragePersistence()
      }
    })().finally(() => {
      initPromise = null
    })
    await initPromise
  }

  const ensureRoom = async (room: string, attempt = 0): Promise<boolean> => {
    const engine = getEngine()
    if (!engine) return false
    try {
      await ensureIdentity(engine)
      if (identity.value !== 'ready') {
        // Pokój czeka na odblokowanie: zapamiętany stan sprawia, że po wpisaniu kodu
        // `onRoomReady` przeładuje i odszyfruje wiadomości wczytane wcześniej jako zablokowane.
        roomState.value = {
          ...roomState.value,
          [room]: identity.value === 'needs_recovery' ? 'waiting' : 'offline_no_key',
        }
        return false
      }
      const res = await engine.prepareRoom(room)
      const was = roomState.value[room]
      roomState.value = { ...roomState.value, [room]: res.state }
      if (res.state === 'ready') {
        if (was && was !== 'ready') opts.onRoomReady?.(room)
        return true
      }
      if (res.state !== 'no_access' && attempt < MAX_RETRIES && !timers.has(room)) {
        timers.set(
          room,
          setTimeout(() => {
            timers.delete(room)
            void ensureRoom(room, attempt + 1)
          }, RETRY_MS),
        )
      }
      return false
    } catch {
      return false
    }
  }

  const run = async (fn: () => Promise<void>, failMessage: (e: unknown) => string): Promise<boolean> => {
    busy.value = true
    error.value = ''
    try {
      await fn()
      return true
    } catch (e) {
      error.value = failMessage(e)
      return false
    } finally {
      busy.value = false
    }
  }

  const recover = (code: string): Promise<boolean> =>
    run(
      async () => {
        await getEngine()!.recover(code)
        identity.value = 'ready'
        recoveryRequest.value = null
        void ensureStoragePersistence()
      },
      (e) => {
        const code = (e as { code?: string } | null)?.code
        // Zły kod to jedyna awaria, którą użytkownik naprawi sam; reszta (sieć, brak kopii) to nie jego wina.
        return code === 'bad_passphrase'
          ? 'Niepoprawny kod odzyskiwania. Sprawdź kod i spróbuj ponownie.'
          : `Nie udało się odblokować czatu${code ? ` (${code})` : ''}. Sprawdź połączenie i spróbuj ponownie.`
      },
    )

  const resetIdentity = (): Promise<boolean> =>
    run(
      async () => {
        recoveryCode.value = (await getEngine()!.resetIdentity()).recoveryCode
        identity.value = 'ready'
        recoveryRequest.value = null
        roomState.value = {}
        void ensureStoragePersistence()
      },
      () => 'Nie udało się utworzyć nowych kluczy. Spróbuj ponownie.',
    )

  /** Dialog przywracania otwiera wyłącznie żądanie użytkownika (albo świeżo utworzony kod). */
  const requestRecovery = (): void => {
    recoveryRequest.value = 'recover'
  }

  const requestReset = (): void => {
    recoveryRequest.value = 'reset'
  }

  const closeRecoveryDialog = (): void => {
    recoveryRequest.value = null
  }

  const ackRecoveryCode = (): void => {
    recoveryCode.value = null
  }

  const reset = (): void => {
    for (const t of timers.values()) clearTimeout(t)
    timers.clear()
    identity.value = 'unknown'
    // Kod zostaje: mógł powstać poza widokiem z dialogiem i czeka na pierwsze pokazanie.
    // Czyści go tylko ackRecoveryCode (nigdy nie jest zapisywany w storage).
    recoveryRequest.value = null
    roomState.value = {}
    error.value = ''
  }

  return {
    identity,
    storagePersisted,
    recoveryCode,
    recoveryRequest,
    roomState,
    busy,
    error,
    ensureRoom,
    recover,
    resetIdentity,
    requestRecovery,
    requestReset,
    closeRecoveryDialog,
    ackRecoveryCode,
    reset,
  }
}
