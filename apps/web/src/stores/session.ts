/**
 * Sesja użytkownika - token OTP, rekord użytkownika i wygaśnięcie (F-07, F-08).
 *
 * Cała komunikacja z API idzie przez `packages/api-client`; w komponentach
 * nie ma ani jednego `fetch` (AGENTS.md § 6).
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
import {
  API_TIMEOUT_MS,
  fail,
  ok,
  OTP_RESEND_SECONDS,
  otpCodeSchema,
  otpRequestSchema,
} from '@ordynariat/shared'

const apiUrl = (): string => import.meta.env.VITE_PB_URL ?? 'http://localhost:8090'

/**
 * Stan logowania OTP przeżywa odświeżenie strony (F-07): bez tego po reloadzie
 * znikał e-mail, cooldown i `otpId`, więc weryfikacja kodu zawsze zawodziła.
 */
const OTP_KEY = 'ordynariat:otp'

interface PendingOtp {
  email: string
  otpId: string
  resendAt: number
}

const readOtp = (): PendingOtp => {
  try {
    const raw = localStorage.getItem(OTP_KEY)
    if (raw) {
      const value = JSON.parse(raw) as Partial<PendingOtp>
      return {
        email: typeof value.email === 'string' ? value.email : '',
        otpId: typeof value.otpId === 'string' ? value.otpId : '',
        resendAt: Number(value.resendAt) || 0,
      }
    }
  } catch {
    /* tryb prywatny / uszkodzony wpis */
  }
  return { email: '', otpId: '', resendAt: 0 }
}

const writeOtp = (value: PendingOtp): void => {
  try {
    localStorage.setItem(OTP_KEY, JSON.stringify(value))
  } catch {
    /* tryb prywatny - stan tylko w pamięci */
  }
}

const clearOtp = (): void => {
  try {
    localStorage.removeItem(OTP_KEY)
  } catch {
    /* ignore */
  }
}

export const useSessionStore = defineStore('session', () => {
  // Klient i repozytoria trzymamy poza stanem Pinia - instancje klas nie serializują się.
  const client = markRaw(createPocketBaseClient({ baseUrl: apiUrl(), timeoutMs: API_TIMEOUT_MS }))
  const session = markRaw(new SessionStore(client))
  const repos = markRaw(createRepositories(client))

  const storedOtp = readOtp()
  const user = ref<User | null>(null)
  const expiresAt = ref<string | null>(null)
  const pendingEmail = ref(storedOtp.email)
  const pendingOtpId = ref(storedOtp.otpId)
  /** Moment (ms), od którego można poprosić o kolejny kod (ADR-0011 § 4). */
  const resendAvailableAt = ref(storedOtp.resendAt)
  // Token w ref, bo getter SessionStore czyta localStorage i nie jest reaktywny —
  // bez tego `isAuthenticated` zostawało false po zalogowaniu (cache computed).
  const token = ref(session.token)

  const isAuthenticated = computed(() => Boolean(token.value))
  const isAdmin = computed(() => user.value?.role === 'admin')
  const userId = computed(() => user.value?.id ?? null)
  /** Token wygasł - sesję trzeba odnowić albo wylogować (F-08). */
  const isExpired = computed(() => {
    if (!expiresAt.value) return false
    return Date.parse(expiresAt.value) <= Date.now()
  })

  /** Odtwarza sesję po odświeżeniu strony (token w localStorage). */
  const restore = (): void => {
    const state = session.restore()
    token.value = state.token
    user.value = state.user
    expiresAt.value = state.token ? expiresAtFromToken(state.token) : null
  }

  /** Żądanie kodu OTP - odpowiedź nigdy nie ujawnia, czy konto istnieje (ADR-0003). */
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
      writeOtp({
        email: pendingEmail.value,
        otpId: pendingOtpId.value,
        resendAt: resendAvailableAt.value,
      })
    }
    return result
  }

  /** Weryfikacja kodu - pole `code` to w API `password` (PocketBase). */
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
      clearOtp()
    }
    return result
  }

  /** Odświeżenie tokenu sesji (30 dni, ADR-0003). */
  const refresh = async (): Promise<Result<AuthSession>> => {
    const result = await repos.auth.refresh()
    if (result.ok) {
      session.setSession(result.data.token, result.data.user)
      token.value = result.data.token
      user.value = result.data.user
      expiresAt.value = result.data.expiresAt
    }
    return result
  }

  /** Odświeżenie rekordu użytkownika z API (rola, aktywna pielgrzymka). */
  const refreshUser = async (): Promise<Result<User>> => {
    const result = await session.refreshUser()
    if (result.ok) user.value = result.data
    return result
  }

  /** Wylogowanie - token zniknie, cache treści publicznych też (F-08). */
  const logout = (): void => {
    session.clear()
    token.value = ''
    user.value = null
    expiresAt.value = null
    pendingOtpId.value = ''
    pendingEmail.value = ''
    clearOtp()
    clearCache()
  }

  // 401 z API kończy sesję (F-08).
  client.onUnauthorized = () => logout()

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
    isExpired,
    userId,
    restore,
    requestOtp,
    verifyOtp,
    refresh,
    refreshUser,
    logout,
  }
})

export type { Result }
export { ok }
