/**
 * Bramki tras pielgrzyma (PR-08): jedna decyzja dla gościa i zalogowanego.
 * Funkcja jest czysta, więc test nie potrzebuje routera ani Pinii.
 */
import type { Router } from 'vue-router'

export interface AuthGuardState {
  authenticated: boolean
  requiresAuth: boolean
  guestOnly: boolean
  redirect?: unknown
}

export interface AuthGuardSessionLike {
  isAuthenticated: boolean
  logout?: () => void
}

/** Dotychczasowa nazwa interfejsu sesji - zostaje jako alias. */
export type AuthSessionLike = AuthGuardSessionLike

export type AuthGuardDecision =
  { name: 'logowanie'; query: { redirect: string } } | { name: 'moje-konto' } | string | null

/**
 * Tylko ścieżka lokalna - adres z `?redirect=` nie może wyprowadzić poza aplikację.
 * Odrzuca adresy absolutne, protokołowe i sieciowe (`//host`).
 */
export const safeRedirectPath = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return null
  try {
    const url = new URL(value, 'http://localhost')
    if (url.origin !== 'http://localhost') return null
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return null
  }
}

export const decideAuthGuard = (state: AuthGuardState, fullPath: string): AuthGuardDecision => {
  if (state.requiresAuth && !state.authenticated) {
    return { name: 'logowanie', query: { redirect: fullPath } }
  }
  if (state.guestOnly && state.authenticated) {
    const target = safeRedirectPath(state.redirect)
    // Cel nie może być ekranem logowania - inaczej powstałaby pętla.
    return target && !target.startsWith('/logowanie') ? target : { name: 'moje-konto' }
  }
  return null
}

/**
 * Rejestruje bramkę. Sesja jest wstrzykiwana, bo router nie może ciągnąć
 * Pinii ani api-client na krytyczną ścieżkę startu (budżet JS, P-09).
 */
export const installAuthGuard = (router: Router, getSession: () => AuthGuardSessionLike): void => {
  router.beforeEach((to) => {
    const session = getSession()
    let authenticated = session.isAuthenticated
    // Jawne przełączenie konta linkiem z panelu (?switch=1): guard wykonuje
    // się podczas początkowej nawigacji, zanim App.onMounted zdąży wczytać
    // initAppData - sesja musi zniknąć tu, inaczej bramka gościa zobaczy
    // żywą sesję i odbije na moje-konto, zapętlając link (issue #307).
    if (to.query.switch !== undefined && authenticated) {
      session.logout?.()
      // Prawdziwy store jest po logout już wylogowany (odczyt na świeżo);
      // gdy mock nie aktualizuje flagi, logout i tak został wywołany,
      // więc decyzję podejmujemy jak dla gościa.
      authenticated = typeof session.logout === 'function' ? false : getSession().isAuthenticated
    }
    return (
      decideAuthGuard(
        {
          authenticated,
          requiresAuth: to.meta.requiresAuth === true,
          guestOnly: to.meta.guestOnly === true,
          redirect: to.query.redirect,
        },
        to.fullPath,
      ) ?? true
    )
  })
}
