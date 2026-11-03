/**
 * Sesja: token i użytkownik w `localStorage`, odczyt JWT payload po stronie klienta
 * (base64url, bez zależności) oraz odświeżenie rekordu użytkownika z API.
 *
 * Klucz tokenu `ordynariat:token` jest zgodny z `apps/web/src/stores/session.ts`,
 * żeby istniejąca aplikacja nie straciła sesji.
 */
import type { Result, User } from '@ordynariat/shared'
import type { PocketBaseClient } from './client.js'

export const TOKEN_STORAGE_KEY = 'ordynariat:token'
export const USER_STORAGE_KEY = 'ordynariat:user'

export interface JwtPayload {
  id?: string
  role?: string
  exp?: number
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isStoredRole = (value: unknown): value is User['role'] => value === 'user' || value === 'admin'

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

/**
 * Przechowuje sesję i komunikuje się z klientem PocketBase.
 * Nie zależy od Vue - to warstwa danych.
 */
export class SessionStore {
  constructor(
    private readonly client: PocketBaseClient,
    private readonly storage: Storage | null = safeStorage(),
  ) {}

  get token(): string {
    try {
      return this.storage?.getItem(TOKEN_STORAGE_KEY) ?? ''
    } catch {
      return ''
    }
  }

  get user(): User | null {
    const raw = this.tryGet(USER_STORAGE_KEY)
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
    if (token) this.trySet(TOKEN_STORAGE_KEY, token)
    else this.tryRemove(TOKEN_STORAGE_KEY)
    if (user) this.trySet(USER_STORAGE_KEY, JSON.stringify(user))
    else this.tryRemove(USER_STORAGE_KEY)
  }

  setToken(token: string): void {
    this.client.setToken(token)
    if (token) this.trySet(TOKEN_STORAGE_KEY, token)
    else this.tryRemove(TOKEN_STORAGE_KEY)
  }

  setUser(user: User | null): void {
    if (user) this.trySet(USER_STORAGE_KEY, JSON.stringify(user))
    else this.tryRemove(USER_STORAGE_KEY)
  }

  /** Wylogowanie po stronie klienta - usuwa token i zapisany rekord. */
  clear(): void {
    this.client.setToken('')
    this.tryRemove(TOKEN_STORAGE_KEY)
    this.tryRemove(USER_STORAGE_KEY)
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
