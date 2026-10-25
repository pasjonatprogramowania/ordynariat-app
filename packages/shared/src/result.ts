/**
 * Wynik operacji warstwy danych - UI nigdy nie dostaje wyjątku (ADR-0014 § 7).
 * `Result<T>` i `AppError` są zdefiniowane w `./types.js`.
 */
import type { AppError, Result } from './types.js'

export const ok = <T>(data: T): Result<T> => ({ ok: true, data })

export const fail = <T = never>(error: AppError): Result<T> => ({ ok: false, error })
