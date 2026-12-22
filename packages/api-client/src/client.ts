/**
 * Klient REST PocketBase - minimalny, bez zależności zewnętrznych.
 * Kolekcje i nazwy pól zgodne z `docs/architecture/model-danych.md`.
 *
 * Klient NIE czyta `import.meta.env` - adres podaje caller (tworzy `createPocketBaseClient`),
 * dzięki czemu pakiet jest testowalny w Vitest.
 */
import type { RawRecord } from '@ordynariat/shared'
import { ApiError, request, type RequestOptions } from './http.js'
import { isTokenExpired } from './session.js'

/** Zapas przed wygaśnięciem tokenu plików (180 s): obraz ładowany chwilę po renderze też się otworzy. */
const FILE_TOKEN_MARGIN_MS = 30_000

export interface ListResult<T> {
  page: number
  perPage: number
  totalItems: number
  totalPages: number
  items: T[]
}

export interface PocketBaseClientOptions {
  token?: string
  /** Nazwa nagłówka z tokenem (domyślnie Authorization). */
  tokenHeader?: string
  timeoutMs?: number
  /** Liczba ponowień żądania (domyślnie 2 dla GET, 0 dla zapisów). */
  retries?: number
  /** Opóźnienia między ponowieniami (ms) - nadpisywalne w testach. */
  retryDelaysMs?: number[]
  /** Wywoływane po odpowiedzi 401 (F-08). */
  onUnauthorized?: () => void
}

export interface PocketBaseClientConfig extends PocketBaseClientOptions {
  baseUrl: string
}

export class PocketBaseClient {
  private token: string
  /** Token plików chronionych (ważny 180 s), patrz `ensureFileToken`. */
  private fileToken = ''
  private readonly options: PocketBaseClientOptions

  /** Wywoływane po odpowiedzi 401 - podpina się je w store sesji (F-08). */
  onUnauthorized: (() => void) | undefined

  constructor(
    private readonly baseUrl: string,
    options: PocketBaseClientOptions = {},
  ) {
    this.token = options.token ?? ''
    this.options = options
    this.onUnauthorized = options.onUnauthorized
  }

  get authToken(): string {
    return this.token
  }

  get url(): string {
    return this.baseUrl
  }

  setToken(token: string): void {
    this.token = token
    this.fileToken = ''
  }

  /**
   * Token plików chronionych (`protected: true`: załączniki czatu, dokumenty, pliki aktualności).
   * PocketBase nie przyjmuje tokenu sesji w `?token=` (odpowiada 404); plik podpisuje osobny token
   * z `POST /api/files/token`, ważny 180 s. Odświeżamy go, gdy zostało mniej niż 30 s.
   * Błąd pobrania nie przerywa widoku: `fileUrl` zwraca adres bez tokenu
   * (plik chroniony pozostanie niedostępny do następnego odświeżenia).
   */
  async ensureFileToken(): Promise<string> {
    if (this.fileToken && !isTokenExpired(this.fileToken, Date.now() + FILE_TOKEN_MARGIN_MS))
      return this.fileToken
    if (!this.token) return ''
    try {
      const response = await this.send<{ token?: unknown }>('/api/files/token', {
        method: 'POST',
        token: this.token,
      })
      this.fileToken = typeof response?.token === 'string' ? response.token : ''
    } catch {
      this.fileToken = ''
    }
    return this.fileToken
  }

  /**
   * Publiczny adres pliku ze storage PocketBase (ADR-0038).
   * Plik jest częścią rekordu treści (news, document), więc reguły
   * kolekcji decydują o dostępie - helper tylko buduje adres.
   */
  fileUrl(collection: string, recordId: string, filename: string): string {
    return buildFileUrl(this.baseUrl, collection, recordId, filename, this.fileToken)
  }

  private async send<T>(path: string, options: RequestOptions): Promise<T> {
    const method = options.method ?? 'GET'
    const merged: RequestOptions = {
      timeout: this.options.timeoutMs,
      retryDelaysMs: this.options.retryDelaysMs,
      tokenHeader: this.options.tokenHeader,
      ...options,
    }
    // Ponowienia dotyczą tylko żądań idempotentnych - zapis nie może się powtórzyć (F-04).
    if (options.retries === undefined && method === 'GET' && this.options.retries !== undefined) {
      merged.retries = this.options.retries
    }
    try {
      return await request<T>(this.baseUrl, path, merged)
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.status === 401 ||
          ((error.status === 403 || error.status === 404) &&
            Boolean(this.token) &&
            isTokenExpired(this.token)))
      ) {
        this.onUnauthorized?.()
      }
      throw error
    }
  }

  async list<T>(collection: string, options: RequestOptions = {}): Promise<ListResult<T>> {
    const response = await this.send<ListResult<T>>(`/api/collections/${collection}/records`, {
      ...options,
      method: 'GET',
      token: options.token ?? this.token,
    })
    return {
      page: response?.page ?? 1,
      perPage: response?.perPage ?? 0,
      totalItems: response?.totalItems ?? 0,
      totalPages: response?.totalPages ?? 0,
      items: response?.items ?? [],
    }
  }

  async view<T>(collection: string, id: string, options: RequestOptions = {}): Promise<T> {
    return this.send<T>(`/api/collections/${collection}/records/${id}`, {
      ...options,
      method: 'GET',
      token: options.token ?? this.token,
    })
  }

  async create<T>(collection: string, body: unknown, options: RequestOptions = {}): Promise<T> {
    return this.send<T>(`/api/collections/${collection}/records`, {
      ...options,
      method: 'POST',
      body,
      token: options.token ?? this.token,
    })
  }

  async update<T>(collection: string, id: string, body: unknown, options: RequestOptions = {}): Promise<T> {
    return this.send<T>(`/api/collections/${collection}/records/${id}`, {
      ...options,
      method: 'PATCH',
      body,
      // Wersja z odczytu - hook PocketBase zwraca 409, gdy rekord się zmienił (A-15).
      headers: {
        ...(options.expectedUpdatedAt ? { 'X-Expected-Updated-At': options.expectedUpdatedAt } : {}),
        ...options.headers,
      },
      token: options.token ?? this.token,
    })
  }

  async remove(collection: string, id: string, options: RequestOptions = {}): Promise<void> {
    await this.send<void>(`/api/collections/${collection}/records/${id}`, {
      ...options,
      method: 'DELETE',
      token: options.token ?? this.token,
    })
  }

  /** Dowolne GET na ścieżkę API (np. endpointy RODO poza kolekcjami). */
  async get<T>(path: string, options: RequestOptions = {}): Promise<T> {
    return this.send<T>(path, { ...options, method: 'GET', token: options.token ?? this.token })
  }

  /** Dowolne POST na ścieżkę API (np. endpointy RODO poza kolekcjami). */
  async post<T>(path: string, body: unknown, options: RequestOptions = {}): Promise<T> {
    return this.send<T>(path, {
      ...options,
      method: 'POST',
      body,
      token: options.token ?? this.token,
    })
  }

  /** Dowolne PUT na ścieżkę API (np. konfiguracja administratora). */
  async put<T>(path: string, body: unknown, options: RequestOptions = {}): Promise<T> {
    return this.send<T>(path, {
      ...options,
      method: 'PUT',
      body,
      token: options.token ?? this.token,
    })
  }

  /** Żądanie kodu OTP - odpowiedź nigdy nie zawiera kodu (ADR-0010 § 9). */
  async requestOtp(body: { email: string; name?: string; phone?: string }): Promise<{ otpId: string }> {
    const response = await this.send<{ otpId?: string } | null>('/api/collections/users/request-otp', {
      method: 'POST',
      body,
    })
    return { otpId: response?.otpId ?? '' }
  }

  /** Logowanie kodem OTP. */
  async authWithOtp(body: { otpId: string; password: string }): Promise<{
    token: string
    record: RawRecord
  }> {
    const response = await this.send<{ token: string; record: RawRecord }>(
      '/api/collections/users/auth-with-otp',
      { method: 'POST', body },
    )
    // Świeże OTP odblokowuje auto-odzysk klucza czatu (jednorazowy grant po stronie API).
    try {
      if (typeof sessionStorage !== 'undefined')
        sessionStorage.setItem('ordynariat_fresh_otp_at', String(Date.now()))
    } catch {
      // Prywatny tryb / zablokowany storage: auto-odzysk po prostu nie zadziała.
    }
    return { token: response.token, record: response.record }
  }

  /** Odświeżenie tokenu sesji (30 dni, ADR-0003). */
  async authRefresh(options: RequestOptions = {}): Promise<{ token: string; record: RawRecord }> {
    const response = await this.send<{ token: string; record: RawRecord }>(
      '/api/collections/users/auth-refresh',
      { ...options, method: 'POST', token: options.token ?? this.token },
    )
    return { token: response.token, record: response.record }
  }

  /** Health check PocketBase - ekran statusu panelu (E3-12). */
  async health(options: RequestOptions = {}): Promise<{ healthy: boolean; message: string }> {
    const response = await this.send<{ code?: number; message?: string }>('/api/health', {
      ...options,
      method: 'GET',
      token: options.token ?? this.token,
    })
    return {
      healthy: (response?.code ?? 200) === 200,
      message: response?.message ?? '',
    }
  }

  /**
   * Zapis zdarzenia eksportu/akcji panelu po stronie API (E3-12).
   * Endpoint weryfikuje rolę `admin` i uzupełnia wpis; UI nie jest źródłem prawdy.
   */
  async logClientEvent(input: {
    action: string
    pilgrimageId?: string
    count?: number
    details?: string
  }): Promise<void> {
    await this.send<{ logged?: boolean }>('/api/ordynariat/log-export', {
      method: 'POST',
      token: this.token,
      body: { action: input.action, pilgrimage: input.pilgrimageId ?? '' },
    })
  }

  /** Twarde usunięcie uczestnika wraz z kontem (E3-14) - tylko rola `admin`. */
  /** Aktualizacja własnego profilu (name, phone) - whitelist po stronie API. */
  async updateProfile(input: {
    name?: string
    phone?: string
  }): Promise<{ id: string; name: string; phone: string }> {
    return this.send<{ id: string; name: string; phone: string }>('/api/ordynariat/profile', {
      method: 'POST',
      body: input,
      token: this.token,
    })
  }
  async deleteParticipantAccount(input: {
    participantId: string
    confirmationName: string
  }): Promise<{ deleted: boolean }> {
    return this.send<{ deleted: boolean }>('/api/ordynariat/delete-participant', {
      method: 'POST',
      body: input,
      token: this.token,
    })
  }

  /** S-07: unieważnienie wszystkich aktywnych sesji zalogowanego konta (rotacja tokenKey). */
  async logoutAll(): Promise<{ ok: boolean }> {
    return this.send<{ ok: boolean }>('/api/ordynariat/auth/logout-all', {
      method: 'POST',
      token: this.token,
    })
  }
}

/** Fabryka klienta - adres podaje caller, klient nie czyta `import.meta.env`. */
export const createPocketBaseClient = (config: PocketBaseClientConfig): PocketBaseClient =>
  new PocketBaseClient(config.baseUrl, config)

/**
 * Adres pliku ze storage PocketBase bez klienta (do widoków tylko do odczytu).
 * Pusty filename = brak pliku, wtedy wywołujący używa fallbacku URL.
 */
export const buildFileUrl = (
  baseUrl: string,
  collection: string,
  recordId: string,
  filename: string,
  token?: string,
): string => {
  const url = `${baseUrl.replace(/\/$/, '')}/api/files/${collection}/${recordId}/${encodeURIComponent(filename)}`
  // PocketBase wymaga tokenu w zapytaniu dla pól `protected`; obraz/PDF/iframe
  // nie potrafią wysłać nagłówka Authorization. Token nie trafia do logów
  // Caddy (filtr usuwa query string), a Referrer-Policy ogranicza wyciek.
  return token ? `${url}?token=${encodeURIComponent(token)}` : url
}
