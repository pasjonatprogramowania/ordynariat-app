/**
 * Sesja panelu - token OTP, rekord użytkownika i rola (E3-02).
 *
 * Osobna instancja niż sesja pielgrzyma: dwie aplikacje = dwa konteksty,
 * panel NIE importuje niczego z `apps/web` (test na to pilnuje).
 */
import { defineStore } from 'pinia'
import { computed, markRaw, ref } from 'vue'
import {
  clearApiCaches,
  clearCache,
  createPocketBaseClient,
  createRepositories,
  expiresAtFromToken,
  SessionStore,
  toAppError,
} from '@ordynariat/api-client'
import type { AuthSession, PendingOtp, Result, User } from '@ordynariat/shared'
import {
  API_TIMEOUT_MS,
  apiBaseForPage,
  browserLocalStorage,
  fail,
  ok,
  OTP_RESEND_SECONDS,
  otpCodeSchema,
  otpRequestSchema,
  pendingOtpExpiresAt,
  readPendingOtp,
  toUser,
  writePendingOtp,
} from '@ordynariat/shared'

// Na telefonie w sieci lokalnej `localhost` z builda oznacza sam telefon,
// a API jest pod tym samym originem co strona (Caddy proxuje `/api/*`).
const apiUrl = (): string => {
  const configured = import.meta.env.VITE_PB_URL
  if (configured) return apiBaseForPage(configured, globalThis.location?.origin ?? '')
  // Dev korzysta z lokalnego API; build produkcyjny bez VITE_PB_URL jest błędem (S-12).
  if (import.meta.env.DEV) return 'http://localhost:8090'
  throw new Error('Brak VITE_PB_URL w buildzie produkcyjnym')
}

/** Konta demo - wyłącznie development, włączane `VITE_DEMO_ACCOUNTS=true`. */
const DEMO_OTP_ID = 'demo'
const DEMO_CODE = '12345'
const DEMO_EMAILS = ['demo@user.pl', 'demo@admin.pl', 'demo@opiekun.pl'] as const

const isDemoAccountEmail = (email: string): boolean =>
  import.meta.env.VITE_DEMO_ACCOUNTS === 'true' &&
  (DEMO_EMAILS as readonly string[]).includes(email.trim().toLowerCase())

/**
 * Klient i repozytoria w zakresie modułu, nie w stanie Pinia - instancje
 * klas nie serializują się, więc store ich nie zwraca (issue #306).
 * Widoki importują je wprost z tego modułu zamiast ze store'a.
 */
export const adminClient = markRaw(
  createPocketBaseClient({
    baseUrl: apiUrl(),
    timeoutMs: API_TIMEOUT_MS,
    tokenHeader: import.meta.env.VITE_PB_TOKEN_HEADER || undefined,
  }),
)
// Panel ma własne klucze sesji i cache - wspólny origin APK nie może
// wylogować pielgrzyma ani skasować jego danych offline (A-05).
export const adminRepos = markRaw(createRepositories(adminClient, 'admin'))

export const useAdminSessionStore = defineStore('adminSession', () => {
  const session = markRaw(new SessionStore(adminClient, { namespace: 'admin' }))

  const user = ref<User | null>(null)
  const expiresAt = ref<string | null>(null)
  const restoredPending = readPendingOtp(browserLocalStorage(), 'admin')
  const pendingEmail = ref(restoredPending?.email ?? '')
  const pendingOtpId = ref(restoredPending?.otpId ?? '')
  const resendAvailableAt = ref(restoredPending?.resendAvailableAt ?? 0)
  // Token w ref — getter SessionStore czyta localStorage i nie jest reaktywny.
  const token = ref(session.token)

  const persistPendingOtp = (): void => {
    const pending: PendingOtp | null = pendingOtpId.value
      ? {
          email: pendingEmail.value,
          otpId: pendingOtpId.value,
          resendAvailableAt: resendAvailableAt.value,
          expiresAt: pendingOtpExpiresAt(),
        }
      : null
    writePendingOtp(browserLocalStorage(), pending, 'admin')
  }

  const clearPendingOtp = (): void => {
    pendingEmail.value = ''
    pendingOtpId.value = ''
    resendAvailableAt.value = 0
    writePendingOtp(browserLocalStorage(), null, 'admin')
  }

  const isAuthenticated = computed(() => Boolean(token.value))
  /** Oczekujący kod pochodzi z konta demo - wtedy obowiązuje kod `12345`. */
  const isDemoPending = computed(
    () => pendingOtpId.value === DEMO_OTP_ID && import.meta.env.VITE_DEMO_ACCOUNTS === 'true',
  )
  const isAdmin = computed(() => user.value?.role === 'admin')
  /** Opiekun grupy (ADR-0042): personel panelu z dostępem do odczytu. */
  const isGuardian = computed(() => user.value?.role === 'opiekun' || Boolean(user.value?.guardianGroup))
  /** Personel panelu: organizator lub opiekun (bramki routera, nawigacja). */
  const isStaff = computed(() => isAdmin.value || isGuardian.value)
  /** Pełny zapis w panelu: tylko organizator; opiekun jest read-only. */
  const canEdit = computed(() => isAdmin.value)
  const isSuperadmin = computed(() => user.value?.isSuperadmin === true)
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
    // Konta demo: żadnego żądania do API i żadnej wysyłki e-maila.
    if (isDemoAccountEmail(parsed.data.email)) {
      pendingEmail.value = parsed.data.email.trim().toLowerCase()
      pendingOtpId.value = DEMO_OTP_ID
      resendAvailableAt.value = Date.now() + OTP_RESEND_SECONDS * 1000
      persistPendingOtp()
      return ok({ otpId: DEMO_OTP_ID })
    }
    const result = await adminRepos.auth.requestOtp({ email: parsed.data.email })
    if (result.ok) {
      pendingEmail.value = parsed.data.email
      pendingOtpId.value = result.data.otpId
      resendAvailableAt.value = Date.now() + OTP_RESEND_SECONDS * 1000
      persistPendingOtp()
    }
    return result
  }

  /** Weryfikacja kodu - w API pole `code` nazywa się `password` (PocketBase). */
  const verifyOtp = async (code: string): Promise<Result<AuthSession>> => {
    // Konta demo: kod 12345 poza schematem 6 cyfr, token z endpointu demo.
    if (isDemoPending.value) {
      if (code.trim() !== DEMO_CODE) {
        return fail({ kind: 'validation', message: 'Kod demo to 12345.', retryable: false })
      }
      try {
        const response = await adminClient.post<{ token: string; record: unknown }>(
          '/api/ordynariat/demo-login',
          {
            email: pendingEmail.value,
            code: DEMO_CODE,
          },
        )
        const parsedUser = toUser(response.record)
        if (!parsedUser.ok) {
          return fail({
            kind: 'validation',
            message: 'Rekord konta demo jest niepoprawny.',
            retryable: false,
          })
        }
        const nextExpiresAt = expiresAtFromToken(response.token)
        session.setSession(response.token, parsedUser.data)
        token.value = response.token
        user.value = parsedUser.data
        expiresAt.value = nextExpiresAt
        clearPendingOtp()
        return { ok: true, data: { token: response.token, user: parsedUser.data, expiresAt: nextExpiresAt } }
      } catch (error) {
        return fail(toAppError(error))
      }
    }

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
    const result = await adminRepos.auth.verifyOtp({ otpId: pendingOtpId.value, code: parsed.data })
    if (result.ok) {
      session.setSession(result.data.token, result.data.user)
      token.value = result.data.token
      user.value = result.data.user
      expiresAt.value = result.data.expiresAt
      clearPendingOtp()
    }
    return result
  }

  /** Odświeżenie tokenu i zapis nowej sesji (nie tylko odpowiedź z API). */
  const refresh = async (): Promise<Result<AuthSession>> => {
    const result = await adminRepos.auth.refresh()
    if (result.ok) {
      session.setSession(result.data.token, result.data.user)
      token.value = result.data.token
      user.value = result.data.user
      expiresAt.value = result.data.expiresAt
    }
    return result
  }

  /** Wylogowanie - token znika, cache panelu i Cache Storage API też (cache pielgrzyma w localStorage zostaje). */
  const logout = (): void => {
    session.clear()
    token.value = ''
    user.value = null
    expiresAt.value = null
    clearPendingOtp()
    clearCache({ namespace: 'admin' })
    void clearApiCaches().catch(() => undefined)
  }

  /** Wylogowanie ze wszystkich urządzeń (S-07): rotuje `tokenKey` w API i czyści lokalną sesję panelu. */
  const logoutAllDevices = async (): Promise<Result<{ ok: boolean }>> => {
    const result = await adminRepos.auth.logoutAll()
    if (result.ok) logout()
    return result
  }

  /** Przekazanie sesji personelu i kontekstu pielgrzymki do aplikacji pielgrzyma (ADR-0090). */
  const handoffToWeb = (pilgrimageId?: string | null): void => {
    if (!token.value) return
    const web = new SessionStore(adminClient, { namespace: 'web' })
    web.setSession(token.value, user.value)
    if (pilgrimageId) {
      try {
        browserLocalStorage()?.setItem('ordynariat:pilgrimage', pilgrimageId)
      } catch {
        /* tryb prywatny / brak storage */
      }
    }
  }

  /** Zapis profilu: stan w pamięci i trwała kopia sesji, żeby po przeładowaniu nie wracały stare dane. */
  const updateUser = (patch: Pick<User, 'name' | 'phone'>): void => {
    if (!user.value) return
    const next: User = { ...user.value, ...patch }
    session.setUser(next)
    user.value = next
  }

  /** Reakcja na 401: sesja wygasa; przekierowanie robi warstwa routera (main.ts). */
  const handleUnauthorized = (): void => logout()

  // Domyślna reakcja, dopóki main.ts nie podłączy przekierowania.
  adminClient.onUnauthorized = handleUnauthorized

  return {
    user,
    expiresAt,
    pendingEmail,
    pendingOtpId,
    resendAvailableAt,
    isAuthenticated,
    isDemoPending,
    isAdmin,
    isGuardian,
    isStaff,
    canEdit,
    isSuperadmin,
    userId,
    restore,
    requestOtp,
    verifyOtp,
    refresh,
    logout,
    logoutAllDevices,
    handoffToWeb,
    handleUnauthorized,
    updateUser,
  }
})
