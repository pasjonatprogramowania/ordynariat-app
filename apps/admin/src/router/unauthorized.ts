/**
 * Reakcja na pierwsze 401 z API: sesja wygasa, a organizator wraca na
 * logowanie z zachowaniem ścieżki. Kilka równoległych żądań nie może
 * wywołać kilku przekierowań - stąd blokada `redirecting`.
 */
export interface UnauthorizedNavigation {
  name: string
  query?: Record<string, string>
}

export interface UnauthorizedDeps {
  logout: () => void
  isLoginRoute: () => boolean
  currentPath: () => string
  replace: (location: UnauthorizedNavigation) => Promise<unknown> | unknown
}

export const createUnauthorizedHandler = (deps: UnauthorizedDeps): (() => void) => {
  let redirecting = false

  return (): void => {
    deps.logout()
    if (redirecting || deps.isLoginRoute()) return

    redirecting = true
    const reset = (): void => {
      redirecting = false
    }

    try {
      void Promise.resolve(
        deps.replace({
          name: 'admin-login',
          query: { redirect: deps.currentPath(), reason: 'expired' },
        }),
      ).then(reset, reset)
    } catch {
      reset()
    }
  }
}
