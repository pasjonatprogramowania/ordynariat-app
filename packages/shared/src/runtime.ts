/**
 * Lekki zestaw helperów startowych - bez zod, bez mapowania rekordów.
 *
 * `@ordynariat/shared` (root) eksportuje walidację i mappery, więc import
 * z niego wciąga `vendor-zod` na krytyczną ścieżkę startu (P-09). Moduły
 * startowe importują ten subpath.
 */
export { API_TIMEOUT_MS, OTP_RESEND_SECONDS, appStoragePrefix } from './constants.js'
export { apiBaseForPage } from './utils.js'
export {
  browserLocalStorage,
  pendingOtpExpiresAt,
  readPendingOtp,
  writePendingOtp,
} from './otp/pendingOtp.js'
export type { PendingOtp } from './otp/pendingOtp.js'
