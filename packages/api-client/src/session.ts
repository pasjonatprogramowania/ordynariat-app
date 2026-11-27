/**
 * Sesja: token i użytkownik w `localStorage`, odczyt JWT payload po stronie klienta
 * (base64url, bez zależności) oraz odświeżenie rekordu użytkownika z API.
 *
 * Klucze są rozdzielone per aplikacja (A-05): `ordynariat:web:token` i
 * `ordynariat:admin:token`. Wspólny origin APK nie może mieszać sesji
 * pielgrzyma i organizatora. Stare klucze `ordynariat:token`/`ordynariat:user`
 * są jednorazowo migrowane na podstawie roli z JWT.
 */
import { appStoragePrefix } from '@ordynariat/shared/runtime'
import type { AppNamespace, Result, User } from '@ordynariat/shared'
import type { PocketBaseClient } from './client.js'

/** Stare, wspólne klucze sprzed A-05 - tylko do migracji. */
export const TOKEN_STORAGE_KEY = 'ordynariat:token'
export const USER_STORAGE_KEY = 'ordynariat:user'

export const sessionTokenKey = (namespace: AppNamespace = 'web'): string =>
  `${appStoragePrefix(namespace)}:token`

export const sessionUserKey = (namespace: AppNamespace = 'web'): string =>
  `${appStoragePrefix(namespace)}:user`

export interface JwtPayload {
  id?: string
  role?: string
  exp?: number
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isStoredRole = (value: unknown): value is User['role'] =>
  value === 'user' || value === 'admin' || value === 'opiekun'

const optionalString = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

/**
 * Lekka kontrola kształtu rekordu użytkownika z `localStorage` - bez zod,
 * żeby ten moduł nie wciągał walidacji na krytyczną ścieżkę startu (issue #168).
 * Pełną walidację rekordu z API robi `toUser` w `refreshUser`.
 */
const toStoredUser = (value: unknown): User | null => {
  if (!isRecord(value)) return null
  const id = value.id
  const email = value.email
  const role = value.role
  if (typeof id !== 'string' || typeof email !== 'string' || !isStoredRole(role)) return null
  return {
    id,
    email,
    role,
    name: optionalString(value.name),
    phone: optionalString(value.phone),
    activePilgrimage: optionalString(value.activePilgrimage),
    assignedPilgrimage: optionalString(value.assignedPilgrimage),
    guardianGroup: optionalString(value.guardianGroup),
    isSuperadmin: value.isSuperadmin === true,
    consentMarketing: typeof value.consentMarketing === 'boolean' ? value.consentMarketing : false,
    lastLoginAt: optionalString(value.lastLoginAt),
    createdAt: optionalString(value.createdAt),
  }
}

/** Dekoduje base64url do bajtów - bez `atob` i bez zależności. */
const decodeBase64Url = (value: string): Uint8Array => {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=')
  const bytes: number[] = []
  for (let i = 0; i < padded.length; i += 4) {
    const a = BASE64_ALPHABET.indexOf(padded.charAt(i))
    const b = BASE64_ALPHABET.indexOf(padded.charAt(i + 1))
    const third = padded.charAt(i + 2)
    const fourth = padded.charAt(i + 3)
    const c = third === '=' ? 0 : BASE64_ALPHABET.indexOf(third)
    const d = fourth === '=' ? 0 : BASE64_ALPHABET.indexOf(fourth)
    bytes.push(((a & 63) << 2) | ((b & 63) >> 4))
    if (third !== '=') bytes.push(((b & 15) << 4) | ((c & 63) >> 2))
    if (fourth !== '=') bytes.push(((c & 3) << 6) | (d & 63))
  }
  return new Uint8Array(bytes)
}

/** Odczyt payloadu JWT (bez weryfikacji podpisu - to nie jest zabezpieczenie). */
export const decodeJwtPayload = (token: string): JwtPayload | null => {
  const payload = token.split('.')[1]
  if (!payload) return null
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(decodeBase64Url(payload)))
    if (!isRecord(parsed)) return null
    return {
      id: typeof parsed.id === 'string' ? parsed.id : undefined,
      role: typeof parsed.role === 'string' ? parsed.role : undefined,
      exp: typeof parsed.exp === 'number' ? parsed.exp : undefined,
    }
  } catch {
    return null
  }
}

/** Moment wygaśnięcia tokenu (ISO) - null, gdy token nie niesie `exp`. */
export const expiresAtFromToken = (token: string): string | null => {
  const exp = decodeJwtPayload(token)?.exp
  return typeof exp === 'number' ? new Date(exp * 1000).toISOString() : null
}

/** Czy token JWT ma przeterminowane pole `exp` (brak `exp` = nie wygasa po dacie). */
export const isTokenExpired = (token: string, nowMs = Date.now()): boolean => {
  const exp = decodeJwtPayload(token)?.exp
  return typeof exp === 'number' && exp * 1000 <= nowMs
}

const safeStorage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export interface SessionState {
  token: string
  user: User | null
}

export interface SessionStoreOptions {
  storage?: Storage | null
  namespace?: AppNamespace
}

export type LegacySessionMigration = 'migrated' | 'skipped' | 'none'

/**
 * Jednorazowa migracja wspólnych kluczy sprzed A-05. Cel wynika z roli w JWT:
 * token organizatora trafia do panelu, pozostałe do aplikacji pielgrzyma.
 * Idempotentna - nowy klucz ma pierwszeństwo, stary jest wtedy usuwany.
 */
export const migrateLegacySession = (
  storage: Storage | null,
  namespace: AppNamespace,
): LegacySessionMigration => {
  if (!storage) return 'none'
  const read = (key: string): string | null => {
    try {
      return storage.getItem(key)
    } catch {
      return null
    }
  }
  const write = (key: string, value: string | null): boolean => {
    try {
      if (value === null) storage.removeItem(key)
      else storage.setItem(key, value)
      return true
    } catch {
      return false
    }
  }

  const legacyToken = read(TOKEN_STORAGE_KEY)
  if (!legacyToken) {
    // Osierocony rekord użytkownika bez tokenu nie jest już do niczego potrzebny.
    if (read(USER_STORAGE_KEY)) write(USER_STORAGE_KEY, null)
    return 'none'
  }

  const target: AppNamespace = decodeJwtPayload(legacyToken)?.role === 'admin' ? 'admin' : 'web'
  if (target !== namespace) return 'skipped'

  if (read(sessionTokenKey(namespace))) {
    write(TOKEN_STORAGE_KEY, null)
    write(USER_STORAGE_KEY, null)
    return 'none'
  }

  if (!write(sessionTokenKey(namespace), legacyToken)) return 'skipped'
  const legacyUser = read(USER_STORAGE_KEY)
  if (legacyUser) write(sessionUserKey(namespace), legacyUser)
  write(TOKEN_STORAGE_KEY, null)
  write(USER_STORAGE_KEY, null)
  return 'migrated'
}

/**
 * Przechowuje sesję i komunikuje się z klientem PocketBase.
 * Nie zależy od Vue - to warstwa danych.
 */
export class SessionStore {
  private readonly storage: Storage | null
  private readonly namespace: AppNamespace

  constructor(
    private readonly client: PocketBaseClient,
    options: SessionStoreOptions = {},
  ) {
    this.storage = options.storage === undefined ? safeStorage() : options.storage
    this.namespace = options.namespace ?? 'web'
    migrateLegacySession(this.storage, this.namespace)
  }

  private get tokenKey(): string {
    return sessionTokenKey(this.namespace)
  }

  private get userKey(): string {
    return sessionUserKey(this.namespace)
  }

  get token(): string {
    try {
      return this.storage?.getItem(this.tokenKey) ?? ''
    } catch {
      return ''
    }
  }

  get user(): User | null {
    const raw = this.tryGet(this.userKey)
    if (!raw) return null
    try {
      const parsed: unknown = JSON.parse(raw)
      return toStoredUser(parsed)
    } catch {
      return null
    }
  }

  /** Identyfikator użytkownika z JWT payload (albo z zapisanego rekordu). */
  get userId(): string | null {
    const fromToken = decodeJwtPayload(this.token)?.id
    if (fromToken) return fromToken
    return this.user?.id ?? null
  }

  get isAuthenticated(): boolean {
    return this.token.length > 0
  }

  get isAdmin(): boolean {
    const role = decodeJwtPayload(this.token)?.role ?? this.user?.role
    return role === 'admin'
  }

  private tryGet(key: string): string | null {
    try {
      return this.storage?.getItem(key) ?? null
    } catch {
      return null
    }
  }

  private trySet(key: string, value: string): void {
    try {
      this.storage?.setItem(key, value)
    } catch {
      /* brak miejsca w storage - sesja żyje tylko w pamięci */
    }
  }

  private tryRemove(key: string): void {
    try {
      this.storage?.removeItem(key)
    } catch {
      /* ignore */
    }
  }

  /** Zapisuje token (także w pamięci klienta) i rekord użytkownika. */
  setSession(token: string, user: User | null): void {
    this.client.setToken(token)
    if (token) this.trySet(this.tokenKey, token)
    else this.tryRemove(this.tokenKey)
    if (user) this.trySet(this.userKey, JSON.stringify(user))
    else this.tryRemove(this.userKey)
  }

  setToken(token: string): void {
    this.client.setToken(token)
    if (token) this.trySet(this.tokenKey, token)
    else this.tryRemove(this.tokenKey)
  }

  setUser(user: User | null): void {
    if (user) this.trySet(this.userKey, JSON.stringify(user))
    else this.tryRemove(this.userKey)
  }

  /** Wylogowanie po stronie klienta - usuwa token i zapisany rekord. */
  clear(): void {
    this.client.setToken('')
    this.tryRemove(this.tokenKey)
    this.tryRemove(this.userKey)
  }

  /** Odtwarza sesję ze storage (po odświeżeniu strony). */
  restore(): SessionState {
    const token = this.token
    const user = this.user
    if (token) this.client.setToken(token)
    return { token, user }
  }

  /**
   * Odświeża rekord użytkownika z API (rola, aktywna pielgrzymka).
   * Walidacja (`toUser`, `Result`) ładuje się dynamicznie, żeby nie
   * wciągać zod na krytyczną ścieżkę startu (issue #168).
   */
  async refreshUser(): Promise<Result<User>> {
    const id = this.userId
    const [{ fail, ok, toAppError }, { toUser }] = await Promise.all([
      import('./result.js'),
      import('@ordynariat/shared'),
    ])
    if (!id) {
      return fail({ kind: 'unauthorized', message: 'Sesja wygasła. Zaloguj się ponownie.', retryable: false })
    }
    try {
      const record = await this.client.view<unknown>('users', id)
      const parsed = toUser(record)
      if (!parsed.ok) {
        return fail({ kind: 'validation', message: 'Rekord użytkownika jest niepoprawny.', retryable: false })
      }
      this.setUser(parsed.data)
      return ok(parsed.data)
    } catch (error) {
      return fail(toAppError(error))
    }
  }
}
