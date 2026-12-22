/**
 * Klient HTTP z twardym limitem czasu - UI nigdy nie czeka na sieć w nieskończoność.
 * Odpowiedzi z danymi osobowymi nie są nigdy cache'owane (ADR-0005).
 *
 * Błędy PocketBase (`data.code`, `data.field`, `data.message`) są zamieniane
 * na czytelne komunikaty po polsku; warstwa UI dostaje `AppError`, nigdy surowy błąd.
 */
import { API_TIMEOUT_MS } from '@ordynariat/shared/runtime'
import type { AppErrorKind, RawRecord } from '@ordynariat/shared'

export const REQUEST_TIMEOUT = API_TIMEOUT_MS

/** Backoff między ponowieniami: 300 ms, 900 ms (+-20% jitter). */
export const RETRY_DELAYS_MS = [300, 900]

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504])

/** Komunikaty dla użytkownika (nie techniczne) wg statusu HTTP. */
const STATUS_MESSAGES: Record<number, string> = {
  400: 'Niektóre dane są nieprawidłowe. Popraw zaznaczone pola.',
  401: 'Sesja wygasła. Zaloguj się ponownie.',
  403: 'Brak uprawnień do tej operacji.',
  404: 'Nie znaleziono żądanego rekordu.',
  409: 'Rekord zmienił się na innym urządzeniu. Odśwież dane i spróbuj ponownie.',
  422: 'Niektóre dane są nieprawidłowe. Popraw zaznaczone pola.',
  429: 'Zbyt wiele prób. Odczekaj do 1 minuty i spróbuj ponownie.',
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly kind: AppErrorKind = 'server',
    readonly code = 0,
    readonly field = '',
    readonly serverMessage = '',
    readonly retryable = false,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  token?: string
  /** Nazwa nagłówka z tokenem (domyślnie Authorization). */
  tokenHeader?: string
  query?: Record<string, string | number | boolean | undefined>
  timeout?: number
  signal?: AbortSignal
  /** Dodatkowe nagłówki, np. `X-Idempotency-Key` dla kolejki offline. */
  headers?: Record<string, string>
  /**
   * Wersja rekordu z odczytu (`updated`). Trafia do nagłówka
   * `X-Expected-Updated-At`; API zwraca 409, gdy rekord zmienił się w międzyczasie.
   */
  expectedUpdatedAt?: string
  /** Liczba ponowień. Domyślnie 2 dla GET/HEAD, 0 dla metod zapisujących. */
  retries?: number
  /** Opóźnienia między ponowieniami (ms) - nadpisywalne w testach. */
  retryDelaysMs?: number[]
  /**
   * Omija cache service workera (`fetch.cache = 'no-store'`). Dla świeżych
   * odczytów, których nie wolno podać z cache (ADR-0117: flaga czatu pielgrzymki).
   */
  fresh?: boolean
}

interface PbErrorBody {
  code: number
  field: string
  message: string
}

/** Komunikaty walidacji PocketBase (`data.<pole>.code`) po polsku. */
const fieldErrorMessage = (code: string, field: string): string => {
  if (code === 'validation_not_unique') {
    return field === 'email' ? 'Ten adres e-mail jest już używany.' : 'Ta wartość jest już używana.'
  }
  if (code === 'validation_is_email' || code === 'validation_invalid_email') {
    return 'Podaj poprawny adres e-mail.'
  }
  if (code === 'validation_required') return 'To pole jest wymagane.'
  return ''
}

const isRecord = (value: unknown): value is RawRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Wyciąga `code`, `field` i `message` z odpowiedzi błędu PocketBase. */
export const readErrorBody = (body: unknown): PbErrorBody => {
  if (!isRecord(body)) return { code: 0, field: '', message: '' }
  const data = isRecord(body.data) ? body.data : {}
  const code = typeof body.code === 'number' ? body.code : typeof data.code === 'number' ? data.code : 0
  const field =
    typeof data.field === 'string'
      ? data.field
      : typeof body.field === 'string'
        ? body.field
        : (Object.keys(data).find((key) => key !== 'code' && key !== 'field' && key !== 'message') ?? '')
  const fieldData = field !== '' && isRecord(data[field]) ? data[field] : null
  const fieldCode = fieldData && typeof fieldData.code === 'string' ? fieldData.code : ''
  const fieldMessage = fieldData && typeof fieldData.message === 'string' ? fieldData.message : ''
  const message =
    fieldErrorMessage(fieldCode, field) ||
    fieldMessage ||
    (typeof data.message === 'string' ? data.message : typeof body.message === 'string' ? body.message : '')
  return { code, field, message }
}

const humanMessage = (status: number): string => {
  const known = STATUS_MESSAGES[status]
  if (known) return known
  if (status >= 500) return 'Błąd serwera. Spróbuj ponownie.'
  if (status === 0) return 'Nie udało się połączyć z serwerem. Spróbuj ponownie.'
  return 'Nie udało się wykonać operacji. Spróbuj ponownie.'
}

const kindForStatus = (status: number): AppErrorKind => {
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  if (status === 400 || status === 422) return 'validation'
  if (status === 0) return 'network'
  return 'server'
}

/** Buduje `ApiError` z odpowiedzi HTTP. */
export const errorFromResponse = (status: number, body: unknown): ApiError => {
  const { code, field, message } = readErrorBody(body)
  // Hook OTP (ADR-0056) podaje dokładny czas („Odczekaj 42 s…") - pokazujemy go zamiast ogólnika.
  const text = status === 429 && message.startsWith('Odczekaj ') ? message : humanMessage(status)
  return new ApiError(text, status, kindForStatus(status), code, field, message, RETRYABLE_STATUS.has(status))
}

const buildUrl = (base: string, path: string, query?: RequestOptions['query']): string => {
  const url = new URL(`${base.replace(/\/$/, '')}${path}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value))
  }
  return url.toString()
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const isAbortError = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')

async function performRequest<T>(base: string, path: string, options: RequestOptions): Promise<T> {
  // Brak adresu serwera to błąd konfiguracji, nie brak sieci (ADR-0014 § 10.4).
  if (base.trim() === '') {
    throw new ApiError(
      'Serwer nie jest skonfigurowany. Spróbuj ponownie później.',
      0,
      'network',
      0,
      '',
      '',
      false,
    )
  }
  const controller = new AbortController()
  const onExternalAbort = (): void => controller.abort()
  if (options.signal) {
    if (options.signal.aborted) controller.abort()
    else options.signal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timer = setTimeout(() => controller.abort(), options.timeout ?? REQUEST_TIMEOUT)
  try {
    const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData
    const response = await fetch(buildUrl(base, path, options.query), {
      method: options.method ?? 'GET',
      signal: controller.signal,
      // ADR-0117: świeży odczyt musi minąć też NetworkFirst service workera.
      ...(options.fresh ? { cache: 'no-store' as const } : {}),
      headers: {
        // FormData ustawia własny `Content-Type` z granicą - nie nadpisujemy.
        ...(isForm ? {} : { 'Content-Type': 'application/json' }),
        ...(options.token ? { [options.tokenHeader ?? 'Authorization']: options.token } : {}),
        ...options.headers,
      },
      body:
        options.body === undefined
          ? undefined
          : isForm
            ? (options.body as FormData)
            : JSON.stringify(options.body),
    })
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      throw errorFromResponse(response.status, body)
    }
    if (response.status === 204) return undefined as T
    const text = await response.text()
    return (text ? JSON.parse(text) : undefined) as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (isAbortError(error)) {
      throw new ApiError('Serwer nie odpowiedział w czasie. Spróbuj ponownie.', 0, 'timeout', 0, '', '', true)
    }
    throw new ApiError('Brak połączenia z internetem. Spróbuj ponownie.', 0, 'network', 0, '', '', true)
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onExternalAbort)
  }
}

/**
 * Żądanie z limitem czasu i ograniczonymi ponowieniami.
 * Ponawiamy tylko żądania idempotentne (GET) oraz błędy sieciowe/timeout.
 */
export async function request<T>(base: string, path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET'
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false
  const retries = offline ? 0 : (options.retries ?? (method === 'GET' ? 2 : 0))
  const delays = options.retryDelaysMs ?? RETRY_DELAYS_MS
  let lastError: ApiError | null = null

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0) {
      const baseDelay = delays[attempt - 1] ?? 0
      const jitter = baseDelay * 0.2 * (Math.random() * 2 - 1)
      await sleep(Math.max(0, baseDelay + jitter))
    }
    try {
      return await performRequest<T>(base, path, options)
    } catch (error) {
      const apiError =
        error instanceof ApiError ? error : new ApiError('Nie udało się wykonać operacji.', 0, 'unknown')
      if (!apiError.retryable || attempt === retries) throw apiError
      lastError = apiError
    }
  }
  throw lastError ?? new ApiError('Nie udało się wykonać operacji.', 0, 'unknown')
}

export interface FetchFileBlobOptions {
  timeoutMs?: number
  signal?: AbortSignal
}

/**
 * Pobiera zasób binarny (np. załącznik do udostępnienia) z limitem czasu (domyślnie `REQUEST_TIMEOUT`).
 * Błąd sieci, timeout lub status HTTP != 2xx zwraca `null`, aby UI mogło przejść do fallbacku.
 */
export async function fetchFileBlob(url: string, options: FetchFileBlobOptions = {}): Promise<Blob | null> {
  const controller = new AbortController()
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT
  const onExternalAbort = () => controller.abort(options.signal?.reason)
  if (options.signal) {
    if (options.signal.aborted) controller.abort(options.signal.reason)
    else options.signal.addEventListener('abort', onExternalAbort, { once: true })
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, { signal: controller.signal })
    return response.ok ? await response.blob() : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onExternalAbort)
  }
}
