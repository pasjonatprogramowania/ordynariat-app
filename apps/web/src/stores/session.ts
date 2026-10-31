/**
 * Sesja użytkownika - token OTP, rekord użytkownika i wygaśnięcie (F-07, F-08).
 *
 * Cała komunikacja z API idzie przez `packages/api-client`; w komponentach
 * nie ma ani jednego `fetch` (AGENTS.md § 6).
 */
import { defineStore } from 'pinia'
import { computed, markRaw, ref } from 'vue'
import { createPocketBaseClient, expiresAtFromToken, SessionStore } from '@ordynariat/api-client'
import type { AuthSession, Result, User } from '@ordynariat/shared'
import { API_TIMEOUT_MS } from '@ordynariat/shared'

/** Repozytoria bez statycznego importu - typ znika w kompilacji (issue #168). */
type Repositories = ReturnType<(typeof import('@ordynariat/api-client'))['createRepositories']>

const apiUrl = (): string => {
  const configured = import.meta.env.VITE_PB_URL
  if (configured) return configured
  // Dev korzysta z lokalnego API; build produkcyjny bez VITE_PB_URL jest błędem.
  if (import.meta.env.DEV) return 'http://localhost:8090'
  throw new Error('Brak VITE_PB_URL w buildzie produkcyjnym')
}

export const useSessionStore = defineStore('session', () => {
  let reposPromise: Promise<Repositories> | null = null

  // Klient i sesję trzymamy poza stanem Pinia - instancje klas nie serializują się.
  const client = markRaw(createPocketBaseClient({ baseUrl: apiUrl(), timeoutMs: API_TIMEOUT_MS }))
  const session = markRaw(new SessionStore(client))

  /**
   * Repozytoria ładują się dynamicznie (osobny chunk), żeby nie wydłużać
   * krytycznej ścieżki startu (issue #168). Obietnica jest współdzielona.
   */
  const loadRepos = (): Promise<Repositories> =>
    (reposPromise ??= import('@ordynariat/api-client').then((m) => m.createRepositories(client)))

  const user = ref<User | null>(null)
  /** Token musi być reaktywny - inaczej isAuthenticated nie odświeża się po OTP. */
  const token = ref<string | null>(null)
  const expiresAt = ref<string | null>(null)
  const pendingEmail = ref('')
  const pendingOtpId = ref('')
  /** Moment (ms), od którego można poprosić o kolejny kod (ADR-0011 § 4). */
  const resendAvailableAt = ref(0)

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
    user.value = state.user
    token.value = state.token ?? null
    expiresAt.value = state.token ? expiresAtFromToken(state.token) : null
  }

  /** Żądanie kodu OTP - odpowiedź nigdy nie ujawnia, czy konto istnieje (ADR-0003). */
  const requestOtp = async (email: string): Promise<Result<{ otpId: string }>> => {
    const [{ otpRequestSchema, fail, OTP_RESEND_SECONDS }, repos] = await Promise.all([
      import('@ordynariat/shared'),
      loadRepos(),
    ])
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

  /** Weryfikacja kodu - pole `code` to w API `password` (PocketBase). */
  const verifyOtp = async (code: string): Promise<Result<AuthSession>> => {
    const [{ otpCodeSchema, fail }, repos] = await Promise.all([import('@ordynariat/shared'), loadRepos()])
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

  /** Odświeżenie tokenu sesji (30 dni, ADR-0003). */
  const refresh = async (): Promise<Result<AuthSession>> => {
    const repos = await loadRepos()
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

  /** Zapis własnego profilu (imię, telefon) - whitelist pól po stronie API. */
  const saveProfile = async (input: {
    name?: string
    phone?: string
  }): Promise<Result<{ id: string; name: string; phone: string }>> => {
    const repos = await loadRepos()
    const result = await repos.auth.updateProfile(input)
    if (result.ok) await refreshUser()
    return result
  }
  /** Wylogowanie - token zniknie, cache treści publicznych też (F-08). */
  const logout = (): void => {
    session.clear()
    token.value = null
    user.value = null
    expiresAt.value = null
    pendingOtpId.value = ''
    pendingEmail.value = ''
    // Czyszczenie cache poza krytyczną ścieżką startu (issue #168, #186).
    void import('@ordynariat/api-client').then((m) => m.clearCache()).catch(() => undefined)
    void import('../pwa/runtimeCaching').then((m) => m.clearApiCaches()).catch(() => undefined)
  }

  // 401 z API kończy sesję (F-08).
  client.onUnauthorized = () => logout()

  return {
    client,
    loadRepos,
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
    saveProfile,
    logout,
  }
})

export type { Result }
