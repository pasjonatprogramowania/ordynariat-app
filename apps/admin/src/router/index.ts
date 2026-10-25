/**
 * Trasy panelu organizatora - wykaz z E3-01 (podzbiór na fale W1-W3:
 * szkielet, guard, kontekst, tabela uczestników; reszta w Z-12).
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
  const contextParam = to.meta.contextParam === 'id' ? String(to.params.id ?? '') : ''
  const decision = decideGuard(
    {
      authenticated: session.isAuthenticated,
      isAdmin: session.isAdmin,
      hasContext: context.hasContext || Boolean(contextParam),
      requiresAdmin: to.meta.requiresAdmin === true,
      requiresContext: to.meta.requiresContext === true,
    },
    to.fullPath,
  )
  if (decision?.redirect) return { name: decision.name, query: { redirect: decision.redirect } }
  if (decision) return { name: decision.name }
  return true
})

router.afterEach((to) => {
  // Tylko trasa, w której `:id` jest pielgrzymką, ustawia kontekst (E3-03 § 7).
  if (to.meta.contextParam !== 'id') return
  const id = to.params.id
  if (typeof id === 'string') useAdminContextStore().syncFromRoute(id)
})

export default router
