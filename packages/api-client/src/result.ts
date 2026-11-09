/**
 * Wynik operacji warstwy danych - UI NIGDY nie dostaje wyjątku (F-04).
 * `Result<T>` i `AppError` są zdefiniowane w `@ordynariat/shared`;
 * `ok`/`fail` też - jedna implementacja dla obu pakietów.
 */
import type { AppError, Result } from '@ordynariat/shared'
import { fail, ok } from '@ordynariat/shared'
import { ApiError, errorFromResponse } from './http.js'

export { ok, fail }

/** Mapuje wartość sukcesu, nie dotyka błędu. */
export const mapResult = <T, U>(result: Result<T>, fn: (value: T) => U): Result<U> =>
  result.ok ? ok(fn(result.data)) : result

/** Zwraca dane albo wartość zapasową. */
export const unwrapOr = <T>(result: Result<T>, fallback: T): T => (result.ok ? result.data : fallback)

/** Zamienia błąd (cokolwiek) na `AppError`. */
export const toAppError = (error: unknown): AppError => {
  if (error instanceof ApiError) {
    const details = error.field ? [{ path: error.field, messageKey: 'validation.record' }] : undefined
    return {
      kind: error.kind,
      message: error.message,
      ...(error.serverMessage ? { serverMessage: error.serverMessage } : {}),
      status: error.status || undefined,
      retryable: error.retryable,
      ...(details ? { details } : {}),
    }
  }
  if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
    return {
      kind: 'timeout',
      message: 'Serwer nie odpowiedział w czasie. Spróbuj ponownie.',
      retryable: true,
    }
  }
  return {
    kind: 'unknown',
    message: 'Nie udało się wykonać operacji. Spróbuj ponownie.',
    retryable: false,
  }
}

/** Buduje `AppError` z odpowiedzi HTTP (np. w testach integracyjnych). */
export const fromHttpStatus = (status: number, body?: unknown): AppError =>
  toAppError(errorFromResponse(status, body ?? null))
