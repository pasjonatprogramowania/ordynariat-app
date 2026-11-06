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

export interface AuthSessionLike {
  isAuthenticated: boolean
}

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
export const installAuthGuard = (router: Router, getSession: () => AuthSessionLike): void => {
  router.beforeEach(
    (to) =>
      decideAuthGuard(
        {
          authenticated: getSession().isAuthenticated,
          requiresAuth: to.meta.requiresAuth === true,
          guestOnly: to.meta.guestOnly === true,
          redirect: to.query.redirect,
        },
        to.fullPath,
      ) ?? true,
  )
}
