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
  const quasarTarget = getScrollTarget(element)
  // Quasar bez klasy `.scroll` zwraca `window`, a AppShell przewija własny
  // QPageContainer - wtedy bierzemy najbliższy kontener strony.
  const target: Element | Window =
    quasarTarget == null || quasarTarget === window
      ? (element.closest('.q-page-container, .scroll, .scroll-y, .overflow-auto') ?? window)
      : quasarTarget
  // `offsetTop` jest względny do najbliższego pozycjonowanego przodka, nie do
  // kontenera przewijania - po błędzie walidacji przewijał w złą stronę.
  const containerTop = target instanceof Element ? target.getBoundingClientRect().top : 0
  const containerScroll = target instanceof Element ? target.scrollTop : window.scrollY
  const top = element.getBoundingClientRect().top - containerTop + containerScroll - offset
  setVerticalScrollPosition(target, Math.max(0, top), prefersReducedMotion() ? 0 : SCROLL_DURATION_MS)
}
