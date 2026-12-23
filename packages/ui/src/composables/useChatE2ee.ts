/**
 * Stan czatu E2E dla magazynów web i admin (ADR-0060): tożsamość, kod odzyskiwania,
 * gotowość pokoi. Silnik kryptograficzny (`ChatE2ee` z api-client) jest wstrzykiwany,
 * dzięki czemu ten moduł nie zależy od sieci ani IndexedDB.
 */
import { ref } from 'vue'
import type { ChatMessage } from '@ordynariat/shared'

export type E2eeIdentityState = 'ready' | 'needs_setup' | 'needs_recovery' | 'unavailable'
export type E2eeRoomState = 'ready' | 'waiting' | 'offline_no_key' | 'no_access'
/** Żądanie użytkownika otwarcia dialogu: wpisanie kodu albo potwierdzenie resetu. */
export type E2eeRecoveryRequest = 'recover' | 'reset' | null

/**
 * Wynik utworzenia tożsamości. `autoRecoverySealed` (opcjonalne, tylko nowszy silnik):
 * kopia klucza jest zapieczętowana kluczem serwera, więc po zalogowaniu e-mailem czat
 * odzyska się sam i nie ma powodu pokazywać kodu odzyskiwania.
 */
export interface E2eeSetupResult {
  recoveryCode: string
  autoRecoverySealed?: boolean
}

/** Stan zabezpieczeń kopii kluczy (opcjonalny - starszy silnik go nie udostępnia). */
export interface E2eeBackupStatus {
  hasBackup: boolean
  autoRecoveryEnabled: boolean
  hasPasskey: boolean
}

/**
 * Silnik kryptograficzny wstrzykiwany do stanu czatu. Metody po `prepareRoom` są
 * opcjonalne: aplikacja działa ze starszym silnikiem, a UI chowa to, czego nie ma.
 */
export interface E2eeEngine {
  init(): Promise<E2eeIdentityState>
  setup(): Promise<E2eeSetupResult>
  recover(code: string): Promise<void>
  resetIdentity(): Promise<E2eeSetupResult>
  prepareRoom(room: string): Promise<{ state: E2eeRoomState; version: number }>
  /** Odblokowanie tożsamości odciskiem palca / FaceID (passkey z PRF). */
  recoverWithPrf?(prfSecret: Uint8Array): Promise<void>
  /** Tryb ścisły: wyłącza automatyczny odzysk po zalogowaniu (kopia tylko pod kodem). */
  disableAutoRecovery?(): Promise<void>
  getBackupStatus?(): Promise<E2eeBackupStatus>
  /** Kod awaryjny z lokalnego zaszyfrowanego magazynu (null na starszym urządzeniu). */
  exportEmergencyCode?(): Promise<string | null>
}

const RETRY_MS = 10_000
const MAX_RETRIES = 30

/** Komunikaty błędów odblokowania znane użytkownikowi; reszta to nie jego wina. */
const RECOVER_ERROR_TEXT: Record<string, string> = {
  bad_passphrase: 'Niepoprawny kod odzyskiwania. Sprawdź kod i spróbuj ponownie.',
  invalid_key:
    'Klucz czatu zmienił się na innym urządzeniu. Spróbuj ponownie, a jeśli to nie pomoże, wybierz „Nie mam kodu”.',
}

const recoverErrorMessage = (e: unknown): string => {
  const code =
    typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : undefined
  const known = code ? RECOVER_ERROR_TEXT[code] : undefined
  if (known) return known
  return `Nie udało się odblokować czatu${code ? ` (${code})` : ''}. Sprawdź połączenie i spróbuj ponownie.`
}

export const useChatE2ee = (
  getEngine: () => E2eeEngine | null,
  opts: {
    onRoomReady?: (room: string) => void
    requestStoragePersistence?: () => Promise<boolean>
    /** Zalogowana osoba: kod odzyskiwania widzi tylko ta, dla której powstał. */
    getOwner?: () => string | null | undefined
  } = {},
) => {
  const identity = ref<E2eeIdentityState | 'unknown'>('unknown')
  const recoveryCode = ref<string | null>(null)
  const recoveryRequest = ref<E2eeRecoveryRequest>(null)
  const roomState = ref<Record<string, E2eeRoomState>>({})
  const busy = ref(false)
  const error = ref('')
  /** Dyskretny, zamykalny komunikat: kopia zapieczętowana, czat odzyska się po zalogowaniu. */
  const autoProtectedNotice = ref(false)
  /** Trwały magazyn przeglądarki dla kluczy E2E: null = jeszcze nie pytano. */
  const storagePersisted = ref<boolean | null>(null)
  /** Stan kopii i kanałów odzysku; starszy silnik bez `getBackupStatus` = wszystko wyłączone. */
  const backupStatus = ref<E2eeBackupStatus>({
    hasBackup: false,
    autoRecoveryEnabled: false,
    hasPasskey: false,
  })
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  let initPromise: Promise<void> | null = null
  // Każdy `reset` podnosi numer. Wynik pracy zaczętej wcześniej dotyczy starego silnika,
  // więc nie może ustawić stanu nowego (#808).
  let generation = 0
  const owner = () => opts.getOwner?.() ?? null
  let secretsOwner = owner()
  // Zakładanie kluczy trwa na serwerze mimo resetu. Dwa naraz dla jednej osoby zostawiłyby
  // kopię, do której pokazany kod nie pasuje, więc następna praca tej osoby czeka na koniec.
  const creating = new Map<string | null, Promise<void>>()

  /** Odświeża stan kopii z silnika; błąd sieci zostawia poprzedni stan i nie rzuca. */
  const refreshBackupStatus = async (): Promise<E2eeBackupStatus> => {
    const started = generation
    try {
      const status = (await getEngine()?.getBackupStatus?.()) ?? {
        hasBackup: false,
        autoRecoveryEnabled: false,
        hasPasskey: false,
      }
      if (started === generation) backupStatus.value = status
    } catch {
      // Brak sieci / starszy silnik: zostaje ostatni znany stan.
    }
    return backupStatus.value
  }

  /**
   * Kod odzyskiwania pokazujemy tylko, gdy naprawdę jest potrzebny. Przy zapieczętowanej
   * kopii (`autoRecoverySealed`) wymuszony modal „zapisz kod na kartce" byłby zbędną
   * przeszkodą w pierwszym wejściu do czatu.
   */
  const applySetupResult = (res: E2eeSetupResult, createdFor: string | null): void => {
    if (createdFor !== owner()) return
    secretsOwner = createdFor
    if (res.autoRecoverySealed === true) {
      autoProtectedNotice.value = true
      return
    }
    recoveryCode.value = res.recoveryCode
  }

  /** `createdFor` to osoba z początku pracy: w trakcie mogła się zmienić, a `reset` przychodzi chwilę później. */
  const createKeys = async (
    createdFor: string | null,
    create: () => Promise<E2eeSetupResult>,
  ): Promise<void> => {
    const work = create().then((res) => applySetupResult(res, createdFor))
    creating.set(createdFor, work)
    try {
      await work
    } finally {
      if (creating.get(createdFor) === work) creating.delete(createdFor)
    }
  }

  /** Czeka na klucze zakładane przed resetem; ich błąd obsługuje ten, kto je zakładał. */
  const pendingKeys = async (): Promise<void> => {
    await creating.get(owner())?.catch(() => undefined)
  }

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
    if (initPromise) return initPromise
    const started = generation
    const createdFor = owner()
    const promise = (async () => {
      await pendingKeys()
      if (started !== generation) return
      const state = await engine.init()
      if (started !== generation) return
      identity.value = state
      if (identity.value === 'ready') {
        if (storagePersisted.value === null) void ensureStoragePersistence()
        void refreshBackupStatus()
      }
      if (identity.value === 'needs_setup') {
        // Pierwsze użycie: klucze powstają automatycznie. Kod pokazujemy tylko, gdy nie ma
        // automatycznego odzysku - inaczej wystarczy dyskretna informacja.
        // Kod pokazujemy także po zmianie pielgrzymki w trakcie: drugi raz nie powstanie.
        await createKeys(createdFor, () => engine.setup())
        if (started !== generation) return
        identity.value = 'ready'
        void ensureStoragePersistence()
        void refreshBackupStatus()
      }
    })().finally(() => {
      if (initPromise === promise) initPromise = null
    })
    initPromise = promise
    await promise
  }

  const ensureRoom = async (room: string, attempt = 0): Promise<boolean> => {
    const engine = getEngine()
    if (!engine) return false
    const started = generation
    try {
      await ensureIdentity(engine)
      if (started !== generation) return false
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
      if (started !== generation) return false
      const was = roomState.value[room]
      roomState.value = { ...roomState.value, [room]: res.state }
      if (res.state === 'ready') {
        clearTimeout(timers.get(room))
        timers.delete(room)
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

  /**
   * #832: odszyfrowanie samo pobiera klucz, który dotarł między ponowieniami. Czytelna wiadomość
   * w czekającym pokoju to więc sygnał, żeby sprawdzić stan od razu, a nie po `RETRY_MS`.
   * Po zmianie klucza czytelne mogą być tylko starsze wiadomości: wtedy pokój dalej czeka.
   */
  const noteDecrypted = (
    room: string,
    messages: ReadonlyArray<Pick<ChatMessage, 'ciphertext' | 'body' | 'encryptedFiles'>>,
  ): void => {
    if (roomState.value[room] !== 'waiting') return
    if (messages.some((m) => m.ciphertext && (m.body || m.encryptedFiles?.length))) void ensureRoom(room)
  }

  const run = async (fn: () => Promise<void>, failMessage: (e: unknown) => string): Promise<boolean> => {
    const started = generation
    busy.value = true
    error.value = ''
    try {
      await fn()
      return true
    } catch (e) {
      if (started === generation) error.value = failMessage(e)
      return false
    } finally {
      if (started === generation) busy.value = false
    }
  }

  /** Tryb ścisły: wyłącza auto-odzysk; kod awaryjny działa dalej ręcznie. */
  const disableAutoRecovery = (): Promise<boolean> =>
    run(
      async () => {
        const started = generation
        await getEngine()?.disableAutoRecovery?.()
        if (started !== generation) return
        backupStatus.value = { ...backupStatus.value, autoRecoveryEnabled: false }
      },
      () => 'Nie udało się wyłączyć automatycznego odzysku. Spróbuj ponownie.',
    )

  /** Kod awaryjny z lokalnego magazynu; starsze urządzenie lub błąd odszyfrowania = null. */
  const loadEmergencyCode = async (): Promise<string | null> => {
    try {
      return (await getEngine()?.exportEmergencyCode?.()) ?? null
    } catch {
      return null
    }
  }

  const recover = (code: string): Promise<boolean> =>
    run(
      async () => {
        const started = generation
        await getEngine()!.recover(code)
        if (started !== generation) return
        identity.value = 'ready'
        recoveryRequest.value = null
        void ensureStoragePersistence()
        void refreshBackupStatus()
      },
      (e) => recoverErrorMessage(e),
    )

  const resetIdentity = (): Promise<boolean> =>
    run(
      async () => {
        const started = generation
        const createdFor = owner()
        await pendingKeys()
        if (started !== generation) return
        await createKeys(createdFor, () => getEngine()!.resetIdentity())
        if (started !== generation) return
        identity.value = 'ready'
        recoveryRequest.value = null
        roomState.value = {}
        void ensureStoragePersistence()
        void refreshBackupStatus()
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

  const dismissAutoProtectedNotice = (): void => {
    autoProtectedNotice.value = false
  }

  const reset = (): void => {
    generation++
    busy.value = false
    initPromise = null
    for (const t of timers.values()) clearTimeout(t)
    timers.clear()
    identity.value = 'unknown'
    // Kod zostaje: mógł powstać poza widokiem z dialogiem i czeka na pierwsze pokazanie.
    // Czyści go ackRecoveryCode albo zmiana osoby (nigdy nie jest zapisywany w storage).
    if (secretsOwner !== owner()) {
      recoveryCode.value = null
      autoProtectedNotice.value = false
    }
    recoveryRequest.value = null
    roomState.value = {}
    error.value = ''
    backupStatus.value = { hasBackup: false, autoRecoveryEnabled: false, hasPasskey: false }
  }

  return {
    identity,
    storagePersisted,
    recoveryCode,
    recoveryRequest,
    autoProtectedNotice,
    backupStatus,
    roomState,
    busy,
    error,
    ensureRoom,
    noteDecrypted,
    refreshBackupStatus,
    disableAutoRecovery,
    loadEmergencyCode,
    recover,
    resetIdentity,
    requestRecovery,
    requestReset,
    closeRecoveryDialog,
    ackRecoveryCode,
    dismissAutoProtectedNotice,
    reset,
  }
}
