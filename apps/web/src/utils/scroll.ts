/**
 * Przewijanie do elementu przez WŁAŚCIWY kontener (AppShell trzyma własny
 * scroll w QPageContainer, więc `window` to zły cel). Szanuje
 * prefers-reduced-motion (§14.9).
 */
import { scroll } from 'quasar'

const { getScrollTarget, setVerticalScrollPosition } = scroll

const SCROLL_DURATION_MS = 300

const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Płynne przewinięcie tak, żeby element znalazł się `offset` px nad celem.
 * Bez animacji, gdy użytkownik prosi o ograniczenie ruchu.
 */
export const scrollToElement = (element: Element, offset = 0): void => {
  const target = getScrollTarget(element)
  const top = (element as HTMLElement).offsetTop - offset
  setVerticalScrollPosition(target, top, prefersReducedMotion() ? 0 : SCROLL_DURATION_MS)
}
