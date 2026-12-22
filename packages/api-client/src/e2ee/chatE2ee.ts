/**
 * Orkiestracja czatu E2E po stronie klienta (ADR-0060): tożsamość, klucze pokoi,
 * dystrybucja i rotacja, szyfrowanie/odszyfrowanie. Logika kryptograficzna jest w
 * `@ordynariat/shared`; tu tylko przepływ danych przez transport i lokalny magazyn.
 */
import {
  ChatCryptoError,
  createRecoveryBlob,
  decryptMessageContent,
  encryptMessage,
  generateIdentity,
  generatePassphrase,
  generateRoomKey,
  restoreIdentity,
  restoreIdentityFromPrf,
  toNonExtractable,
  unwrapRoomKey,
  wrapRoomKey,
  type EncryptedFileMeta,
  type MessageContent,
} from '@ordynariat/shared'
import { ApiError } from '../http.js'
import type { KeyStore, SealedRecoverySecret } from './keyStore.js'

export interface RoomKeyStatus {
  currentVersion: number
  rotationNeeded: boolean
  members: Array<{ user: string; publicKey: string | null; versions: number[] }>
}

/** Granica sieciowa — implementacja PocketBase w `ChatKeysRepository`, atrapa w testach. */
export interface ChatKeyTransport {
  getRoomStatus(room: string): Promise<RoomKeyStatus>
  getOwnRoomKey(room: string, version: number): Promise<string | null>
  /** `false` = serwer odrzucił zapis (konflikt korzenia, rotacja zbędna, brak członkostwa). */
  createRoomKey(input: {
    room: string
    user: string
    keyVersion: number
    wrappedKey: string
    epochRoot: boolean
  }): Promise<boolean>
  deleteOwnRoomKeys(): Promise<void>
  /** Usuwa własną kopię klucza jednej wersji (np. nierozpakowywalną), by ktoś z pokoju opakował ją od nowa. */
  deleteOwnRoomKey(room: string, version: number): Promise<void>
  getPublicKey(): Promise<string | null>
  publishPublicKey(publicKey: string): Promise<void>
  getBackup(): Promise<string | null>
  saveBackup(blob: string): Promise<void>
  /** Opcjonalne: zapis kodu odzyskiwania pod KEK serwera (auto-odzysk po OTP). `false` = niedostępne. */
  sealAutoRecovery?(payload: string): Promise<boolean>
  /** Opcjonalne: kod odzyskiwania pod KEK serwera lub `null`, gdy auto-odzysk jest wyłączony/niedostępny. */
  unsealAutoRecovery?(): Promise<string | null>
  disableAutoRecovery?(): Promise<void>
  savePasskeyBackup?(input: { passkeyBlob: string; credentialId: string }): Promise<void>
  getPasskeyBackup?(): Promise<{ passkeyBlob: string; credentialId: string } | null>
  getBackupStatus?(): Promise<BackupStatus>
}

export interface BackupStatus {
  hasBackup: boolean
  autoRecoveryEnabled: boolean
  hasPasskey: boolean
}

export type IdentityState = 'ready' | 'needs_setup' | 'needs_recovery' | 'unavailable'
export interface RoomState {
  /**
   * `waiting`: brak klucza — ktoś z pokoju musi nas dopisać; `offline_no_key`: brak sieci i brak lokalnego klucza;
   * `no_access`: serwer odmówił (nie jesteśmy członkiem pokoju, np. superadmin bez przypisania) — bez ponowień.
   */
  state: 'ready' | 'waiting' | 'offline_no_key' | 'no_access'
  version: number
}
export interface CipherFields {
  ciphertext: string
  iv: string
  keyVersion: number
}

const MAX_WRAPS_PER_CALL = 100

/**
 * Zaszyfrowany lokalnie kod awaryjny: klucz opakowujący jest non-extractable i zostaje
 * na urządzeniu, a sam kod nigdy nie trafia do magazynu w jawnej postaci.
 */
const sealLocalRecoveryCode = async (code: string): Promise<SealedRecoverySecret> => {
  const wrapKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, new TextEncoder().encode(code))
  return { wrapKey, iv, ct }
}

const unsealLocalRecoveryCode = async (secret: SealedRecoverySecret): Promise<string | null> => {
  try {
    const iv = new Uint8Array(secret.iv)
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, secret.wrapKey, secret.ct)
    return new TextDecoder().decode(plain)
  } catch {
    return null
  }
}

interface DecryptInput {
  ciphertext?: string
  iv?: string
  keyVersion?: number
  author: string
  body?: string
}

export class ChatE2ee {
  private identity: { publicKey: string; privateKey: CryptoKey } | null = null
  /** Rozpakowane, wyeksportowalne klucze — tylko w pamięci i tylko do dopisywania członków. */
  private readonly extractable = new Map<string, CryptoKey>()
  /**
   * Bieżąca wersja klucza pokoju według serwera (ostatnie `prepareRoom`). Serwer odrzuca wiadomości
   * pod inną wersją, więc `encrypt` nie sięga po starszy klucz, którego użycie byłoby tylko „bezpiecznym" pozorem.
   */
  private readonly serverVersion = new Map<string, number>()

  constructor(private readonly deps: { userId: string; transport: ChatKeyTransport; store: KeyStore }) {}

  private get userId(): string {
    return this.deps.userId
  }

  async init(): Promise<IdentityState> {
    const local = await this.deps.store.getIdentity(this.userId)
    let serverKey: string | null | undefined
    try {
      serverKey = await this.deps.transport.getPublicKey()
    } catch (e) {
      // 403 to odmowa dostępu (np. wyłączony czat), nie brak sieci - nie udajemy trybu offline.
      if (e instanceof ApiError && e.status === 403) throw e
      serverKey = undefined // brak sieci
    }
    if (local) {
      if (serverKey === undefined || serverKey === local.publicKey) {
        this.identity = local
        return 'ready'
      }
      // Na serwerze jest inny klucz (tożsamość zresetowana na innym urządzeniu) — lokalny jest nieaktualny.
      await this.deps.store.clear(this.userId)
      this.identity = null
      return 'needs_recovery'
    }
    if (serverKey === undefined) return 'unavailable'
    if (!serverKey) return 'needs_setup'
    // Auto-odzysk: sesja OTP pozwala serwerowi oddać kod odzyskiwania pod KEK.
    try {
      const code = await this.deps.transport.unsealAutoRecovery?.()
      if (code) {
        await this.recover(code)
        return 'ready'
      }
    } catch {
      // Auto-odzysk niedostępny (wygasłe OTP, 503) — zostaje ręczne wpisanie kodu.
    }
    return 'needs_recovery'
  }

  /** Pierwsze uruchomienie: zwraca kod odzyskiwania, który UI pokazuje JEDEN raz. */
  async setup(): Promise<{ recoveryCode: string; autoRecoverySealed: boolean }> {
    return this.createIdentity()
  }

  /** Utrata kodu i urządzenia: nowa tożsamość; stare kopie kluczy pokoi są usuwane i opakowywane na nowo. */
  async resetIdentity(): Promise<{ recoveryCode: string; autoRecoverySealed: boolean }> {
    await this.deps.transport.deleteOwnRoomKeys()
    await this.deps.store.clear(this.userId)
    this.extractable.clear()
    return this.createIdentity()
  }

  private async createIdentity(): Promise<{
    recoveryCode: string
    autoRecoverySealed: boolean
  }> {
    const fresh = await generateIdentity()
    const recoveryCode = generatePassphrase()
    const blob = await createRecoveryBlob(fresh.privateKey, recoveryCode)
    const locked = await toNonExtractable(fresh.privateKey)
    // Najpierw kopia, potem klucz publiczny — nie ma stanu „klucz bez możliwości odzysku".
    await this.deps.transport.saveBackup(blob)
    await this.deps.transport.publishPublicKey(fresh.publicKey)
    // Best effort: serwer bez skonfigurowanego KEK (503) nie może przerwać konfiguracji.
    let autoRecoverySealed = false
    try {
      autoRecoverySealed = (await this.deps.transport.sealAutoRecovery?.(recoveryCode)) ?? false
    } catch {
      autoRecoverySealed = false
    }
    const identity = { publicKey: fresh.publicKey, privateKey: locked }
    await this.deps.store.putIdentity(this.userId, identity)
    this.identity = identity
    await this.sealRecoveryCode(recoveryCode)
    return { recoveryCode, autoRecoverySealed }
  }

  /** Lokalna zaszyfrowana kopia kodu: najlepszy wysiłek, brak miejsca nie przerywa konfiguracji. */
  private async sealRecoveryCode(code: string): Promise<void> {
    try {
      await this.deps.store.putRecoverySecret?.(this.userId, await sealLocalRecoveryCode(code))
    } catch {
      // Magazyn bez miejsca / bez IndexedDB: kod działa dalej z kopii odzyskiwania na serwerze.
    }
  }

  /** Nowe urządzenie: odtwarza klucz prywatny z kopii na serwerze i kodu odzyskiwania. */
  async recover(code: string): Promise<void> {
    const blob = await this.deps.transport.getBackup()
    if (!blob) throw new ChatCryptoError('unsupported', 'Brak kopii klucza na serwerze.')
    const privateKey = await restoreIdentity(blob, code)
    const publicKey = await this.deps.transport.getPublicKey()
    if (!publicKey) throw new ChatCryptoError('unsupported', 'Brak klucza publicznego na serwerze.')
    await this.assertIdentityPair(publicKey, privateKey)
    const identity = { publicKey, privateKey }
    await this.deps.store.putIdentity(this.userId, identity)
    this.identity = identity
    await this.sealRecoveryCode(code)
  }

  /** Odzysk kluczem passkey (PRF): odtwarza tożsamość z kopii passkey i zapisuje ją lokalnie. */
  async recoverWithPrf(prfSecret: Uint8Array): Promise<void> {
    const backup = await this.deps.transport.getPasskeyBackup?.()
    if (!backup) throw new ChatCryptoError('unsupported', 'Brak kopii klucza passkey na serwerze.')
    const privateKey = await restoreIdentityFromPrf(backup.passkeyBlob, prfSecret, this.userId)
    const publicKey = await this.deps.transport.getPublicKey()
    if (!publicKey) throw new ChatCryptoError('unsupported', 'Brak klucza publicznego na serwerze.')
    await this.assertIdentityPair(publicKey, privateKey)
    const identity = { publicKey, privateKey }
    await this.deps.store.putIdentity(this.userId, identity)
    this.identity = identity
  }

  /**
   * Dowód, że klucz prywatny z kopii to para klucza publicznego z serwera: opakowuje
   * losowy klucz pod klucz publiczny i rozpakowuje go kluczem prywatnym. Crypto nie ma
   * funkcji wyprowadzającej klucz publiczny z prywatnego, więc dowodzimy parę wymianą
   * ECDH na losowych danych. Niezgodna para = `invalid_key` (bez zapisu tożsamości).
   */
  private async assertIdentityPair(publicKey: string, privateKey: CryptoKey): Promise<void> {
    const ctx = { room: 'identity-check', version: 1 }
    const probe = await generateRoomKey()
    const wrapped = await wrapRoomKey(probe, publicKey, ctx)
    try {
      await unwrapRoomKey(wrapped, privateKey, ctx)
    } catch {
      throw new ChatCryptoError('invalid_key', 'Klucz z kopii nie pasuje do klucza publicznego na serwerze.')
    }
  }

  /** Wyłącza auto-odzysk po stronie serwera (kod odzyskiwania działa dalej ręcznie). */
  async disableAutoRecovery(): Promise<void> {
    await this.deps.transport.disableAutoRecovery?.()
  }

  /** Stan kopii i kanałów odzysku; atrapa transportu bez tych metod = wszystko wyłączone. */
  async getBackupStatus(): Promise<BackupStatus> {
    return (
      (await this.deps.transport.getBackupStatus?.()) ?? {
        hasBackup: false,
        autoRecoveryEnabled: false,
        hasPasskey: false,
      }
    )
  }

  /** Zwraca 20-znakowy kod awaryjny z lokalnego zaszyfrowanego magazynu (lub null na starszym urządzeniu). */
  async exportEmergencyCode(): Promise<string | null> {
    const secret = await this.deps.store.getRecoverySecret?.(this.userId)
    return secret ? unsealLocalRecoveryCode(secret) : null
  }

  private requireIdentity(): { publicKey: string; privateKey: CryptoKey } {
    if (!this.identity) throw new ChatCryptoError('no_key', 'Czat nie jest odblokowany na tym urządzeniu.')
    return this.identity
  }

  /** Klucz pokoju z magazynu lub z własnej kopii na serwerze (rozpakowanej kluczem prywatnym). */
  private async loadKey(room: string, version: number): Promise<CryptoKey | null> {
    const cached = await this.deps.store.getRoomKey(this.userId, room, version)
    if (cached) return cached
    const key = await this.unwrapOwn(room, version, false)
    if (key) await this.deps.store.putRoomKey(this.userId, room, version, key)
    return key
  }

  private async extractableKey(room: string, version: number): Promise<CryptoKey | null> {
    const id = `${room}|${version}`
    const hit = this.extractable.get(id)
    if (hit) return hit
    const key = await this.unwrapOwn(room, version, true)
    if (key) this.extractable.set(id, key)
    return key
  }

  /**
   * Pobiera i rozpakowuje własną kopię klucza dowolnej wersji. Kopię, która się nie rozpakowuje
   * (wstawił ją ktoś inny albo uszkodzona), usuwamy, żeby dystrybutor opakował klucz od nowa
   * (ADR-0060 pkt 5) — inaczej pokój lub historia zostałyby zablokowane na stałe.
   */
  private async unwrapOwn(room: string, version: number, extractable: boolean): Promise<CryptoKey | null> {
    let wrapped: string | null
    try {
      wrapped = await this.deps.transport.getOwnRoomKey(room, version)
    } catch {
      return null
    }
    if (!wrapped) return null
    const identity = this.requireIdentity()
    try {
      return await unwrapRoomKey(wrapped, identity.privateKey, { room, version }, { extractable })
    } catch (e) {
      if (!(e instanceof ChatCryptoError && e.code === 'unwrap_failed')) throw e
      try {
        // Po resecie tożsamości na innym urządzeniu kopia jest poprawna, tylko nie dla nas — nie kasujemy.
        if ((await this.deps.transport.getPublicKey()) === identity.publicKey) {
          await this.deps.transport.deleteOwnRoomKey(room, version)
        }
      } catch {
        // brak sieci — spróbujemy przy następnym wejściu do pokoju
      }
      return null
    }
  }

  /**
   * Synchronizacja kluczy pokoju: tworzy pierwszą wersję lub rotuje po odejściu członka,
   * a potem opakowuje klucze członkom, którzy ich jeszcze nie mają.
   */
  async prepareRoom(room: string): Promise<RoomState> {
    const identity = this.requireIdentity()
    let status: RoomKeyStatus
    try {
      status = await this.deps.transport.getRoomStatus(room)
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        // 403 bez wyjaśnienia = brak członkostwa. Z wyjaśnieniem (np. wyłączony czat)
        // nie udajemy braku dostępu do pokoju - oddajemy błąd wołającemu.
        if (!e.serverMessage) return { state: 'no_access', version: 0 }
        throw e
      }
      const v = await this.deps.store.getLatestRoomVersion(this.userId, room)
      return v > 0 ? { state: 'ready', version: v } : { state: 'offline_no_key', version: 0 }
    }

    let version = status.currentVersion
    if (version === 0 || status.rotationNeeded) {
      const next = version + 1
      const key = await generateRoomKey()
      const wrappedKey = await wrapRoomKey(key, identity.publicKey, { room, version: next })
      const created = await this.deps.transport.createRoomKey({
        room,
        user: this.userId,
        keyVersion: next,
        wrappedKey,
        epochRoot: true,
      })
      if (created) {
        this.extractable.set(`${room}|${next}`, key)
        const raw = await crypto.subtle.exportKey('raw', key)
        const locked = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
        await this.deps.store.putRoomKey(this.userId, room, next, locked)
      }
      // Przegrany wyścig o korzeń albo sukces — w obu przypadkach odświeżamy stan z serwera.
      status = await this.deps.transport.getRoomStatus(room)
      version = status.currentVersion
    }

    this.serverVersion.set(room, version)
    const key = await this.loadKey(room, version)
    if (!key) return { state: 'waiting', version }
    await this.distribute(room, status)
    return { state: 'ready', version }
  }

  private async distribute(room: string, status: RoomKeyStatus): Promise<void> {
    let budget = MAX_WRAPS_PER_CALL
    for (let v = 1; v <= status.currentVersion && budget > 0; v++) {
      const missing = status.members.filter(
        (m) => m.user !== this.userId && m.publicKey && !m.versions.includes(v),
      )
      if (missing.length === 0) continue
      const key = await this.extractableKey(room, v)
      if (!key) continue
      for (const m of missing) {
        if (budget-- <= 0) return
        try {
          const wrappedKey = await wrapRoomKey(key, m.publicKey!, { room, version: v })
          await this.deps.transport.createRoomKey({
            room,
            user: m.user,
            keyVersion: v,
            wrappedKey,
            epochRoot: false,
          })
        } catch {
          // Niepoprawny klucz publiczny lub konflikt (ktoś był szybszy) — pomijamy adresata.
        }
      }
    }
  }

  async encrypt(room: string, text: string, files: EncryptedFileMeta[] = []): Promise<CipherFields> {
    const version =
      this.serverVersion.get(room) ?? (await this.deps.store.getLatestRoomVersion(this.userId, room))
    const key = version > 0 ? await this.deps.store.getRoomKey(this.userId, room, version) : null
    if (!key) throw new ChatCryptoError('no_key', 'Brak klucza pokoju na tym urządzeniu.')
    const enc = await encryptMessage(key, text, { room, version, author: this.userId }, files)
    return { ciphertext: enc.ciphertext, iv: enc.iv, keyVersion: version }
  }

  /** Wiadomości sprzed szyfrowania (`keyVersion` 0 / brak szyfrogramu) zwracają jawne `body`. */
  async decrypt(room: string, msg: DecryptInput): Promise<string> {
    return (await this.decryptContent(room, msg)).text
  }

  /** Treść i klucze plików z koperty (ADR-0062). */
  async decryptContent(room: string, msg: DecryptInput): Promise<MessageContent> {
    const version = msg.keyVersion ?? 0
    if (!msg.ciphertext || !msg.iv || version < 1) return { text: msg.body ?? '', files: [] }
    const key = await this.loadKey(room, version)
    if (!key) throw new ChatCryptoError('no_key', 'Brak klucza do tej wiadomości.')
    return decryptMessageContent(
      key,
      { ciphertext: msg.ciphertext, iv: msg.iv },
      { room, version, author: msg.author },
    )
  }
}
