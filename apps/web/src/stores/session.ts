/**
 * Sesja użytkownika - token OTP, rekord użytkownika i wygaśnięcie (F-07, F-08).
 *
 * Cała komunikacja z API idzie przez `packages/api-client`; w komponentach
 * nie ma ani jednego `fetch` (AGENTS.md § 6).
 */
import { defineStore } from 'pinia'
import { computed, markRaw, ref } from 'vue'
import { createPocketBaseClient } from '@ordynariat/api-client/client'
import { expiresAtFromToken, SessionStore } from '@ordynariat/api-client/session'
import type { AuthSession, PendingOtp, Result, User } from '@ordynariat/shared'
import {
  API_TIMEOUT_MS,
  apiBaseForPage,
  browserLocalStorage,
  pendingOtpExpiresAt,
  readPendingOtp,
  writePendingOtp,
} from '@ordynariat/shared/runtime'

/** Repozytoria bez statycznego importu - typ znika w kompilacji (issue #168). */
type Repositories = ReturnType<(typeof import('@ordynariat/api-client'))['createRepositories']>

const apiUrl = (): string => {
  const configured = import.meta.env.VITE_PB_URL
  // Na telefonie w sieci lokalnej `localhost` z builda oznacza sam telefon,
  // a API jest pod tym samym originem co strona (Caddy proxuje `/api/*`).
  if (configured) return apiBaseForPage(configured, globalThis.location?.origin ?? '')
  // Dev korzysta z lokalnego API; build produkcyjny bez VITE_PB_URL jest błędem.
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
 * Klient HTTP w zakresie modułu, nie w stanie Pinia - instancje klas
 * nie serializują się, więc store ich nie zwraca (issue #306).
 * Widoki importują go wprost z tego modułu zamiast ze store'a.
 */
export const sessionClient = markRaw(
  createPocketBaseClient({
    baseUrl: apiUrl(),
    timeoutMs: API_TIMEOUT_MS,
    tokenHeader: import.meta.env.VITE_PB_TOKEN_HEADER || undefined,
  }),
)

export const useSessionStore = defineStore('session', () => {
  let reposPromise: Promise<Repositories> | null = null

  // Sesję trzymamy poza stanem Pinia - instancje klas nie serializują się.
  const session = markRaw(new SessionStore(sessionClient))
  // Token z localStorage musi trafić do klienta HTTP zanim pierwszy widok
  // wykona żądanie; inaczej request bez Authorization kończy się 401 i logout.
  session.restore()

  /**
   * Repozytoria ładują się dynamicznie (osobny chunk), żeby nie wydłużać
   * krytycznej ścieżki startu (issue #168). Obietnica jest współdzielona.
   */
  const loadRepos = (): Promise<Repositories> =>
    (reposPromise ??= import('@ordynariat/api-client')
      .then((m) => m.createRepositories(sessionClient))
      .catch((error) => {
        reposPromise = null
        throw error
      }))

  const user = ref<User | null>(session.user)
  /** Token musi być reaktywny - inaczej isAuthenticated nie odświeża się po OTP. */
  // Start z zapisanego tokenu: bramka tras i pierwszy widok widzą sesję
  // jeszcze przed `restore()` w warstwie danych (PR-06/PR-08).
  const token = ref<string | null>(session.token || null)
  const expiresAt = ref<string | null>(session.token ? expiresAtFromToken(session.token) : null)
  /**
   * Licznik wylogowań - lotne odpowiedzi (refresh/verifyOtp/refreshUser w locie)
   * nie mogą wskrzesić sesji po `logout()`. Przy starcie PWA odświeżenie tokenu
   * leci automatycznie, a użytkownik może wylogować się zanim wróci odpowiedź.
   */
  let sessionEpoch = 0
  const restoredPending = readPendingOtp(browserLocalStorage(), 'web')
  const pendingEmail = ref(restoredPending?.email ?? '')
  const pendingOtpId = ref(restoredPending?.otpId ?? '')
  /** Moment (ms), od którego można poprosić o kolejny kod (ADR-0011 § 4). */
  const resendAvailableAt = ref(restoredPending?.resendAvailableAt ?? 0)

  const persistPendingOtp = (): void => {
    const pending: PendingOtp | null = pendingOtpId.value
      ? {
          email: pendingEmail.value,
          otpId: pendingOtpId.value,
          resendAvailableAt: resendAvailableAt.value,
          expiresAt: pendingOtpExpiresAt(),
        }
      : null
    writePendingOtp(browserLocalStorage(), pending, 'web')
  }

  const clearPendingOtp = (): void => {
    pendingEmail.value = ''
    pendingOtpId.value = ''
    resendAvailableAt.value = 0
    writePendingOtp(browserLocalStorage(), null, 'web')
  }

  const isAuthenticated = computed(() => Boolean(token.value))
  /** Oczekujący kod pochodzi z konta demo - wtedy obowiązuje kod `12345`. */
  const isDemoPending = computed(
    () => pendingOtpId.value === DEMO_OTP_ID && import.meta.env.VITE_DEMO_ACCOUNTS === 'true',
  )
  const isAdmin = computed(() => user.value?.role === 'admin')
  const isStaff = computed(() => user.value?.role === 'admin' || user.value?.role === 'opiekun')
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
    const epoch = sessionEpoch
    const [{ otpRequestSchema, fail, ok, OTP_RESEND_SECONDS }, repos] = await Promise.all([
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
    // Konta demo: żadnego żądania do API i żadnej wysyłki e-maila.
    if (isDemoAccountEmail(parsed.data.email)) {
      if (epoch !== sessionEpoch) return ok({ otpId: DEMO_OTP_ID })
      pendingEmail.value = parsed.data.email.trim().toLowerCase()
      pendingOtpId.value = DEMO_OTP_ID
      resendAvailableAt.value = Date.now() + OTP_RESEND_SECONDS * 1000
      persistPendingOtp()
      return ok({ otpId: DEMO_OTP_ID })
    }
    const result = await repos.auth.requestOtp({ email: parsed.data.email })
    if (result.ok) {
      // Wylogowano w trakcie żądania - nie odtwarzamy "pół-sesji" (ekran kodu).
      if (epoch !== sessionEpoch) return result
      pendingEmail.value = parsed.data.email
      pendingOtpId.value = result.data.otpId
      resendAvailableAt.value = Date.now() + OTP_RESEND_SECONDS * 1000
      persistPendingOtp()
    }
    return result
  }

  /** Weryfikacja kodu - pole `code` to w API `password` (PocketBase). */
  const verifyOtp = async (code: string): Promise<Result<AuthSession>> => {
    const epoch = sessionEpoch
    const { otpCodeSchema, fail, toUser } = await import('@ordynariat/shared')

    // Konta demo: kod 12345 poza schematem 6 cyfr, token z endpointu demo.
    if (isDemoPending.value) {
      if (code.trim() !== DEMO_CODE) {
        return fail({ kind: 'validation', message: 'Kod demo to 12345.', retryable: false })
      }
      try {
        const response = await sessionClient.post<{ token: string; record: unknown }>(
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
        // Wylogowano w trakcie weryfikacji - spóźniona odpowiedź nie wskrzesza sesji.
        if (epoch !== sessionEpoch) {
          return {
            ok: true,
            data: { token: response.token, user: parsedUser.data, expiresAt: nextExpiresAt },
          }
        }
        session.setSession(response.token, parsedUser.data)
        token.value = response.token
        user.value = parsedUser.data
        expiresAt.value = nextExpiresAt
        clearPendingOtp()
        return { ok: true, data: { token: response.token, user: parsedUser.data, expiresAt: nextExpiresAt } }
      } catch (error) {
        // Ładujemy mapowanie błędu dopiero w gałęzi demo, żeby nie wciągać
        // repozytoriów do krytycznej ścieżki startu (issue #168).
        const { toAppError } = await import('@ordynariat/api-client')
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
    const repos = await loadRepos()
    const result = await repos.auth.verifyOtp({ otpId: pendingOtpId.value, code: parsed.data })
    if (result.ok) {
      // Wylogowano w trakcie weryfikacji - spóźniona odpowiedź nie wskrzesza sesji.
      if (epoch !== sessionEpoch) return result
      session.setSession(result.data.token, result.data.user)
      token.value = result.data.token
      user.value = result.data.user
      expiresAt.value = result.data.expiresAt
      clearPendingOtp()
    }
    return result
  }

  /** Odświeżenie tokenu sesji (30 dni, ADR-0003). */
  const refresh = async (): Promise<Result<AuthSession>> => {
    const epoch = sessionEpoch
    const repos = await loadRepos()
    const result = await repos.auth.refresh()
    if (result.ok) {
      // Wylogowano w trakcie odświeżania - spóźniona odpowiedź nie wskrzesza sesji.
      if (epoch !== sessionEpoch) return result
      session.setSession(result.data.token, result.data.user)
      token.value = result.data.token
      user.value = result.data.user
      expiresAt.value = result.data.expiresAt
    }
    return result
  }

  /** Odświeżenie rekordu użytkownika z API (rola, aktywna pielgrzymka). */
  const refreshUser = async (): Promise<Result<User>> => {
    const epoch = sessionEpoch
    const result = await session.refreshUser()
    if (result.ok) {
      // Wylogowano w trakcie odświeżania - nie odtwarzamy rekordu po wylogowaniu.
      // `session.refreshUser()` zdążył już zapisać odpowiedź w storage, więc
      // sprzątamy ją, o ile w międzyczasie nie zalogowano się ponownie.
      if (epoch !== sessionEpoch) {
        if (!token.value) session.clear()
        return result
      }
      user.value = result.data
    }
    return result
  }

  /**
   * Przekazanie sesji organizatora do panelu (A-05). Panel ma osobne klucze,
   * więc po przejściu z aplikacji pielgrzyma nie trzeba logować się drugi raz.
   */
  const handoffToAdmin = (): void => {
    if (!token.value) return
    const admin = new SessionStore(sessionClient, { namespace: 'admin' })
    admin.setSession(token.value, user.value)
  }

  /** Wylogowanie - token zniknie, cache treści publicznych też (F-08). */
  const logout = (): void => {
    sessionEpoch += 1
    session.clear()
    token.value = null
    user.value = null
    expiresAt.value = null
    clearPendingOtp()
    // Czyszczenie cache poza krytyczną ścieżką startu (issue #168, #186).
    void import('@ordynariat/api-client').then((m) => m.clearCache()).catch(() => undefined)
    void import('../pwa/runtimeCaching').then((m) => m.clearApiCaches()).catch(() => undefined)
    // Osobowe migawki offline (kontakty, dokumenty) znikają; pieśni i modlitwy zostają.
    // Import dynamiczny, żeby nie ciągnąć Pinia do krytycznej ścieżki startu.
    void import('./offline')
      .then((m) => {
        try {
          m.useOfflineStore().clearPersonal()
        } catch {
          /* brak aktywnej Pinii (np. test) - nie ma czego czyścić */
        }
      })
      .catch(() => undefined)
  }

  /** Wylogowanie ze wszystkich urządzeń (S-07): unieważnia tokeny na serwerze i czyści lokalną sesję. */
  const logoutAllDevices = async (): Promise<Result<{ ok: boolean }>> => {
    const repos = await loadRepos()
    const result = await repos.auth.logoutAll()
    if (result.ok) logout()
    return result
  }

  // 401 z API kończy sesję (F-08).
  sessionClient.onUnauthorized = () => logout()

  return {
    loadRepos,
    user,
    expiresAt,
    pendingEmail,
    pendingOtpId,
    resendAvailableAt,
    isAuthenticated,
    isDemoPending,
    isAdmin,
    isStaff,
    isExpired,
    userId,
    restore,
    requestOtp,
    verifyOtp,
    refresh,
    refreshUser,
    handoffToAdmin,
    logoutAllDevices,
    logout,
  }
})

export type { Result }
