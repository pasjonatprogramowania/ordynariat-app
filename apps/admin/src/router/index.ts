/**
 * Trasy panelu organizatora - pełna tabela z E3-01.
 *
 * `base` to `/admin/` (vite.config), więc ścieżki są względne wobec niego.
 * Każdy widok ładuje się leniwie; kontekst pielgrzymki NIE jest segmentem
 * ścieżki poza trasą jawnie wskazującą pielgrzymkę.
 */
import { createRouter, createWebHistory } from 'vue-router'
import { useAdminContextStore } from '@/stores/adminContext'
import { useAdminSessionStore } from '@/stores/adminSession'
import { decideGuard } from './guards'
import { routes } from './routes'

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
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
      hasContext: context.hasContext || fromParams,
      requiresAdmin: to.meta.requiresAdmin === true,
      requiresContext: to.meta.requiresAdminContext === true,
      guestOnly: to.meta.guestOnly === true,
    },
    to.fullPath,
  )
  if (decision?.redirect) return { name: decision.name, query: { redirect: decision.redirect } }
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
