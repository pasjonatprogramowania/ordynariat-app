/**
 * Sesja panelu - token OTP, rekord użytkownika i rola (E3-02).
 *
 * Osobna instancja niż sesja pielgrzyma: dwie aplikacje = dwa konteksty,
 * panel NIE importuje niczego z `apps/web` (test na to pilnuje).
 */
import { defineStore } from 'pinia'
import { computed, markRaw, ref } from 'vue'
import {
  clearCache,
  createPocketBaseClient,
  createRepositories,
  expiresAtFromToken,
  SessionStore,
} from '@ordynariat/api-client'
import type { AuthSession, Result, User } from '@ordynariat/shared'
import { API_TIMEOUT_MS, fail, OTP_RESEND_SECONDS, otpCodeSchema, otpRequestSchema } from '@ordynariat/shared'

const apiUrl = (): string => import.meta.env.VITE_PB_URL ?? 'http://localhost:8090'

export const useAdminSessionStore = defineStore('adminSession', () => {
  const client = markRaw(createPocketBaseClient({ baseUrl: apiUrl(), timeoutMs: API_TIMEOUT_MS }))
  const session = markRaw(new SessionStore(client))
  const repos = markRaw(createRepositories(client))

  const user = ref<User | null>(null)
  const expiresAt = ref<string | null>(null)
  const pendingEmail = ref('')
  const pendingOtpId = ref('')
  const resendAvailableAt = ref(0)
  // Token w ref — getter SessionStore czyta localStorage i nie jest reaktywny.
  const token = ref(session.token)

  const isAuthenticated = computed(() => Boolean(token.value))
  const isAdmin = computed(() => user.value?.role === 'admin')
  const userId = computed(() => user.value?.id ?? null)

  const restore = (): void => {
    const state = session.restore()
    token.value = state.token
    user.value = state.user
    expiresAt.value = state.token ? expiresAtFromToken(state.token) : null
  }

  /** Żądanie kodu OTP - odpowiedź nigdy nie ujawnia, czy konto istnieje. */
  const requestOtp = async (email: string): Promise<Result<{ otpId: string }>> => {
    const parsed = otpRequestSchema.safeParse({ email })
    if (!parsed.success) {
      return fail({
        kind: 'validation',
        message: 'Podaj poprawny adres e-mail.',
        retryable: false,
        details: [{ path: 'email', messageKey: 'validation.email' }],
      })
    }
    const result = await repos.auth.requestOtp({ email: parsed.data.email })
    if (result.ok) {
      pendingEmail.value = parsed.data.email
      pendingOtpId.value = result.data.otpId
      resendAvailableAt.value = Date.now() + OTP_RESEND_SECONDS * 1000
    }
    return result
  }

  /** Weryfikacja kodu - w API pole `code` nazywa się `password` (PocketBase). */
  const verifyOtp = async (code: string): Promise<Result<AuthSession>> => {
    const parsed = otpCodeSchema.safeParse(code)
    if (!parsed.success) {
      return fail({
        kind: 'validation',
        message: 'Kod to 6 cyfr.',
        retryable: false,
        details: [{ path: 'code', messageKey: 'validation.otp' }],
      })
    }
    if (!pendingOtpId.value) {
      return fail({
        kind: 'validation',
        message: 'Najpierw poproś o kod logowania.',
        retryable: false,
      })
    }
    const result = await repos.auth.verifyOtp({ otpId: pendingOtpId.value, code: parsed.data })
    if (result.ok) {
      session.setSession(result.data.token, result.data.user)
      token.value = result.data.token
      user.value = result.data.user
      expiresAt.value = result.data.expiresAt
      pendingOtpId.value = ''
    }
    return result
  }

  /** Wylogowanie - token znika, cache treści też. */
  const logout = (): void => {
    session.clear()
    token.value = ''
    user.value = null
    expiresAt.value = null
    pendingOtpId.value = ''
    pendingEmail.value = ''
    clearCache()
  }

  /** Reakcja na 401: sesja wygasa; przekierowanie robi warstwa routera (main.ts). */
  const handleUnauthorized = (): void => logout()

  // Domyślna reakcja, dopóki main.ts nie podłączy przekierowania.
  client.onUnauthorized = handleUnauthorized

  return {
    client,
    repos,
    user,
    expiresAt,
    pendingEmail,
    pendingOtpId,
    resendAvailableAt,
    isAuthenticated,
    isAdmin,
    userId,
    restore,
    requestOtp,
    verifyOtp,
    logout,
    handleUnauthorized,
  }
})
