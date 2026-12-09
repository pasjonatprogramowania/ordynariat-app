/**
 * Trasy panelu organizatora - pełna tabela z E3-01.
 *
 * `base` to `/admin/` (vite.config), więc ścieżki są względne wobec niego.
 * Każdy widok ładuje się leniwie; kontekst pielgrzymki NIE jest segmentem
 * ścieżki poza trasą jawnie wskazującą pielgrzymkę.
 */
import { createRouter, createWebHashHistory, createWebHistory } from 'vue-router'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { decideGuard } from './guards'
import { routes } from './routes'

export const router = createRouter({
  // Cordova serwuje panel jako /admin/index.html i nie mapuje katalogu
  // /admin/ na index.html. Hash bez BASE_URL bazuje na ścieżce dokumentu,
  // więc adres /admin/index.html#/... przeżywa pełne wczytanie (ADR-0032).
  history:
    import.meta.env.VITE_ROUTER_MODE === 'hash'
      ? createWebHashHistory()
      : createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior: () => ({ top: 0 }),
})

router.beforeEach((to) => {
  const session = useAdminSessionStore()
  const context = useAdminContextStore()
  const fromParams =
    to.meta.contextFromParams === true && typeof to.params.id === 'string' && to.params.id.length > 0
  const decision = decideGuard(
    {
      authenticated: session.isAuthenticated,
      isAdmin: session.isAdmin,
      isStaff: session.isStaff,
      hasContext: context.hasContext || fromParams,
      requiresAdmin: to.meta.requiresAdmin === true,
      requiresFullAdmin: to.meta.requiresFullAdmin === true,
      requiresContext: to.meta.requiresAdminContext === true,
      requiresPendingOtp: to.meta.requiresPendingOtp === true,
      hasPendingOtp: Boolean(session.pendingOtpId),
      guestOnly: to.meta.guestOnly === true,
    },
    to.fullPath,
  )
  if (decision?.redirect) return { name: decision.name, query: { redirect: decision.redirect } }
  if (decision?.query) return { name: decision.name, query: decision.query }
  if (decision) return { name: decision.name }
  return true
})

router.afterEach((to) => {
  // Trasa z jawnym :id pielgrzymki ustawia kontekst (link działa po wklejeniu, E3-03 § 7).
  // Uwaga: :id uczestnika NIE jest identyfikatorem pielgrzymki - dlatego flaga w meta.
  if (to.meta.contextFromParams !== true) return
  const id = to.params.id
  if (typeof id === 'string' && id.length > 0) useAdminContextStore().syncFromRoute(id)
})

export default router
